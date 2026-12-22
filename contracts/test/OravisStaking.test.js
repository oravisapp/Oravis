const { expect } = require('chai');
const { ethers } = require('hardhat');
const { loadFixture, time } = require('@nomicfoundation/hardhat-toolbox/network-helpers');

const E = (n) => ethers.parseEther(String(n));
const DAY = 24 * 60 * 60;

async function deploy(cooldownDays = 7, Token = 'MockToken') {
  const [owner, alice, bob, mallory] = await ethers.getSigners();
  const token = await ethers.deployContract(Token);
  const staking = await ethers.deployContract('OravisStaking', [await token.getAddress(), cooldownDays * DAY, owner.address]);
  for (const s of [alice, bob, mallory]) {
    await token.mint(s.address, E(1000));
    await token.connect(s).approve(await staking.getAddress(), ethers.MaxUint256);
  }
  return { owner, alice, bob, mallory, token, staking };
}
const base = () => deploy(7);

describe('OravisStaking', () => {
  describe('deploy', () => {
    it('stores the token, cooldown and owner', async () => {
      const { owner, token, staking } = await loadFixture(base);
      expect(await staking.token()).to.equal(await token.getAddress());
      expect(await staking.cooldown()).to.equal(7 * DAY);
      expect(await staking.owner()).to.equal(owner.address);
      expect(await staking.stakingOpen()).to.equal(true);
    });

    it('rejects a zero token, a zero owner and a cooldown over 30 days', async () => {
      const [owner] = await ethers.getSigners();
      const token = await ethers.deployContract('MockToken');
      const F = await ethers.getContractFactory('OravisStaking');
      await expect(F.deploy(ethers.ZeroAddress, DAY, owner.address)).to.be.revertedWithCustomError(F, 'ZeroAddress');
      await expect(F.deploy(await token.getAddress(), DAY, ethers.ZeroAddress)).to.be.revertedWithCustomError(F, 'OwnableInvalidOwner');
      await expect(F.deploy(await token.getAddress(), 31 * DAY, owner.address)).to.be.revertedWithCustomError(F, 'CooldownTooLong');
      await expect(F.deploy(await token.getAddress(), 30 * DAY, owner.address)).not.to.be.reverted;
    });
  });

  describe('stake', () => {
    it('moves tokens in and records the position', async () => {
      const { alice, token, staking } = await loadFixture(base);
      const tx = staking.connect(alice).stake(E(100));
      await expect(tx).to.changeTokenBalances(token, [alice, staking], [E(-100), E(100)]);
      await expect(tx).to.emit(staking, 'Staked').withArgs(alice.address, E(100), E(100));
      const ts = await time.latest();
      expect(await staking.stakedOf(alice.address)).to.equal(E(100));
      expect(await staking.totalStaked()).to.equal(E(100));
      const [staked, cooling, unlockAt, since] = await staking.positionOf(alice.address);
      expect([staked, cooling, unlockAt, since]).to.deep.equal([E(100), 0n, 0n, BigInt(ts)]);
    });

    it('keeps the original start time when adding to a stake', async () => {
      const { alice, staking } = await loadFixture(base);
      await staking.connect(alice).stake(E(10));
      const first = await time.latest();
      await time.increase(3 * DAY);
      await staking.connect(alice).stake(E(5));
      const [staked, , , since] = await staking.positionOf(alice.address);
      expect(staked).to.equal(E(15));
      expect(since).to.equal(first);
    });

    it('rejects zero, missing approval and a closed pool', async () => {
      const { owner, alice, bob, token, staking } = await loadFixture(base);
      await expect(staking.connect(alice).stake(0)).to.be.revertedWithCustomError(staking, 'ZeroAmount');
      await token.connect(bob).approve(await staking.getAddress(), 0);
      await expect(staking.connect(bob).stake(E(1))).to.be.revertedWithCustomError(token, 'ERC20InsufficientAllowance');
      await expect(staking.connect(owner).setStakingOpen(false)).to.emit(staking, 'StakingOpenSet').withArgs(false);
      await expect(staking.connect(alice).stake(E(1))).to.be.revertedWithCustomError(staking, 'StakingClosed');
    });

    it('credits only what arrives for a fee-on-transfer token', async () => {
      const { alice, token, staking } = await deploy(7, 'FeeToken');
      await staking.connect(alice).stake(E(100)); // 2% burned on the way in
      expect(await staking.stakedOf(alice.address)).to.equal(E(98));
      expect(await staking.totalStaked()).to.equal(E(98));
      expect(await token.balanceOf(await staking.getAddress())).to.equal(E(98));
      await staking.connect(alice).requestUnstake(E(98));
      await time.increase(7 * DAY);
      await staking.connect(alice).withdraw();
      expect(await token.balanceOf(await staking.getAddress())).to.equal(0n);
      expect(await staking.totalCooling()).to.equal(0n);
    });
  });

  describe('unstake', () => {
    it('cools down, then withdraws to the staker only', async () => {
      const { alice, bob, token, staking } = await loadFixture(base);
      await staking.connect(alice).stake(E(100));
      const tx = await staking.connect(alice).requestUnstake(E(40));
      const unlockAt = BigInt(await time.latest()) + BigInt(7 * DAY);
      await expect(tx).to.emit(staking, 'UnstakeRequested').withArgs(alice.address, E(40), E(40), unlockAt);
      expect(await staking.stakedOf(alice.address)).to.equal(E(60));
      expect(await staking.totalStaked()).to.equal(E(60));
      expect(await staking.totalCooling()).to.equal(E(40));

      await expect(staking.connect(alice).withdraw()).to.be.revertedWithCustomError(staking, 'StillCooling').withArgs(unlockAt);
      await expect(staking.connect(bob).withdraw()).to.be.revertedWithCustomError(staking, 'NothingToWithdraw');
      await time.increaseTo(unlockAt);
      const w = staking.connect(alice).withdraw();
      await expect(w).to.changeTokenBalances(token, [alice, staking], [E(40), E(-40)]);
      await expect(w).to.emit(staking, 'Withdrawn').withArgs(alice.address, E(40));
      expect(await staking.totalCooling()).to.equal(0n);
      await expect(staking.connect(alice).withdraw()).to.be.revertedWithCustomError(staking, 'NothingToWithdraw');
    });

    it('rejects zero and more than staked', async () => {
      const { alice, staking } = await loadFixture(base);
      await staking.connect(alice).stake(E(10));
      await expect(staking.connect(alice).requestUnstake(0)).to.be.revertedWithCustomError(staking, 'ZeroAmount');
      await expect(staking.connect(alice).requestUnstake(E(11)))
        .to.be.revertedWithCustomError(staking, 'InsufficientStake').withArgs(E(10), E(11));
    });

    it('restarts the cooldown on a new request and clears the start time at zero', async () => {
      const { alice, staking } = await loadFixture(base);
      await staking.connect(alice).stake(E(10));
      await staking.connect(alice).requestUnstake(E(4));
      await time.increase(5 * DAY);
      await staking.connect(alice).requestUnstake(E(6));
      const [staked, cooling, unlockAt, since] = await staking.positionOf(alice.address);
      expect(staked).to.equal(0n);
      expect(cooling).to.equal(E(10));
      expect(since).to.equal(0n);
      expect(unlockAt).to.equal(BigInt(await time.latest()) + BigInt(7 * DAY));
    });

    it('cancels a cooldown back into the stake', async () => {
      const { alice, staking } = await loadFixture(base);
      await staking.connect(alice).stake(E(10));
      await staking.connect(alice).requestUnstake(E(10));
      await expect(staking.connect(alice).cancelUnstake()).to.emit(staking, 'UnstakeCancelled').withArgs(alice.address, E(10), E(10));
      const [staked, cooling, unlockAt, since] = await staking.positionOf(alice.address);
      expect([staked, cooling, unlockAt]).to.deep.equal([E(10), 0n, 0n]);
      expect(since).to.equal(BigInt(await time.latest()));
      expect(await staking.totalStaked()).to.equal(E(10));
      expect(await staking.totalCooling()).to.equal(0n);
      await expect(staking.connect(alice).cancelUnstake()).to.be.revertedWithCustomError(staking, 'NothingCooling');
    });

    it('withdraws in the same block when the cooldown is zero', async () => {
      const { alice, token, staking } = await deploy(0);
      await staking.connect(alice).stake(E(5));
      await staking.connect(alice).requestUnstake(E(5));
      await expect(staking.connect(alice).withdraw()).to.changeTokenBalance(token, alice, E(5));
    });

    it('keeps unstaking and withdrawals open while new stakes are paused', async () => {
      const { owner, alice, token, staking } = await loadFixture(base);
      await staking.connect(alice).stake(E(20));
      await staking.connect(owner).setStakingOpen(false);
      await staking.connect(alice).requestUnstake(E(20));
      await staking.connect(alice).cancelUnstake();
      await staking.connect(alice).requestUnstake(E(20));
      await time.increase(7 * DAY);
      await expect(staking.connect(alice).withdraw()).to.changeTokenBalance(token, alice, E(20));
    });

    it('keeps each staker separate', async () => {
      const { alice, bob, staking } = await loadFixture(base);
      await staking.connect(alice).stake(E(30));
      await staking.connect(bob).stake(E(70));
      await staking.connect(bob).requestUnstake(E(70));
      await expect(staking.connect(alice).requestUnstake(E(31))).to.be.revertedWithCustomError(staking, 'InsufficientStake');
      await time.increase(7 * DAY);
      await expect(staking.connect(alice).withdraw()).to.be.revertedWithCustomError(staking, 'NothingToWithdraw');
      expect(await staking.stakedOf(alice.address)).to.equal(E(30));
      expect(await staking.totalStaked()).to.equal(E(30));
      expect(await staking.totalCooling()).to.equal(E(70));
    });
  });

  describe('owner', () => {
    it('only the owner can pause and recover', async () => {
      const { mallory, token, staking } = await loadFixture(base);
      await expect(staking.connect(mallory).setStakingOpen(false)).to.be.revertedWithCustomError(staking, 'OwnableUnauthorizedAccount');
      await expect(staking.connect(mallory).recover(await token.getAddress(), mallory.address, 1))
        .to.be.revertedWithCustomError(staking, 'OwnableUnauthorizedAccount');
    });

    it('can never take staked or cooling tokens, only the surplus', async () => {
      const { owner, alice, bob, token, staking } = await loadFixture(base);
      const addr = await staking.getAddress();
      await staking.connect(alice).stake(E(100));
      await staking.connect(bob).stake(E(50));
      await staking.connect(bob).requestUnstake(E(50));
      expect(await staking.surplus()).to.equal(0n);
      await expect(staking.connect(owner).recover(await token.getAddress(), owner.address, 1))
        .to.be.revertedWithCustomError(staking, 'ExceedsSurplus').withArgs(0n, 1n);

      await token.connect(bob).transfer(addr, E(3)); // sent by mistake, not staked
      expect(await staking.surplus()).to.equal(E(3));
      await expect(staking.connect(owner).recover(await token.getAddress(), owner.address, E(4)))
        .to.be.revertedWithCustomError(staking, 'ExceedsSurplus').withArgs(E(3), E(4));
      await expect(staking.connect(owner).recover(await token.getAddress(), owner.address, E(3)))
        .to.emit(staking, 'Recovered').withArgs(await token.getAddress(), owner.address, E(3));

      // every staker can still leave in full
      await staking.connect(alice).requestUnstake(E(100));
      await time.increase(7 * DAY);
      await expect(staking.connect(alice).withdraw()).to.changeTokenBalance(token, alice, E(100));
      await expect(staking.connect(bob).withdraw()).to.changeTokenBalance(token, bob, E(50));
      expect(await token.balanceOf(addr)).to.equal(0n);
    });

    it('recovers any other token in full', async () => {
      const { owner, alice, staking } = await loadFixture(base);
      const other = await ethers.deployContract('MockToken');
      await other.mint(alice.address, E(9));
      await other.connect(alice).transfer(await staking.getAddress(), E(9));
      await expect(staking.connect(owner).recover(await other.getAddress(), alice.address, E(9))).to.changeTokenBalance(other, alice, E(9));
      await expect(staking.connect(owner).recover(await other.getAddress(), ethers.ZeroAddress, 1)).to.be.revertedWithCustomError(staking, 'ZeroAddress');
    });

    it('hands over ownership in two steps', async () => {
      const { owner, alice, staking } = await loadFixture(base);
      await staking.connect(owner).transferOwnership(alice.address);
      expect(await staking.owner()).to.equal(owner.address);
      await staking.connect(alice).acceptOwnership();
      expect(await staking.owner()).to.equal(alice.address);
    });
  });
});
