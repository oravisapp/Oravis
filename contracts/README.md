# Oravis contracts

On-chain code for Oravis. There is one contract today: `OravisStaking`, the $ORVS staking pool that the
[Stake page](https://useoravis.app/stake) describes. It is written and tested, but not deployed yet: it needs the
$ORVS token address first.

## OravisStaking

[`src/OravisStaking.sol`](src/OravisStaking.sol) holds staked $ORVS and pays no rewards. A stake does two things on
Oravis: it lifts your Season 1 tier, so points earn with the tier's boost, and it counts as the lock that lets you
propose markets and register builder codes. The site reads `stakedOf(address)`.

These rules are enforced by the contract itself:

| Rule | How |
|---|---|
| Only you can take your tokens out | `withdraw` always pays `msg.sender`, and nothing else moves staked tokens. |
| Unstaking takes two steps | `requestUnstake` starts a cooldown; `withdraw` releases the tokens once it has passed. `cancelUnstake` puts them back. |
| The cooldown cannot change | It is set at deploy (0 to 30 days) and stored as `immutable`. A new request restarts the cooldown for everything cooling. |
| The owner cannot touch stakes | The owner can pause **new** stakes and recover tokens sent by mistake. For $ORVS, `recover` only releases the `surplus()` above what stakers own. |
| Leaving is never paused | `requestUnstake`, `cancelUnstake` and `withdraw` work while staking is paused. |
| Fee-on-transfer tokens are safe | A stake is credited with the amount that actually arrived. Rebasing tokens are not supported. |

Ownership moves in two steps (`transferOwnership`, then `acceptOwnership`), and the owner can give it up for good
with `renounceOwnership`.

### Interface

```solidity
function stake(uint256 amount) external;              // approve the pool for `amount` first
function requestUnstake(uint256 amount) external;
function cancelUnstake() external;
function withdraw() external;

function stakedOf(address account) external view returns (uint256);
function positionOf(address account) external view returns (uint256 staked, uint256 cooling, uint64 unlockAt, uint64 since);
function totalStaked() external view returns (uint256);
function totalCooling() external view returns (uint256);
function surplus() external view returns (uint256);

function setStakingOpen(bool open) external;           // owner
function recover(IERC20 stray, address to, uint256 amount) external;  // owner
```

Events: `Staked`, `UnstakeRequested`, `UnstakeCancelled`, `Withdrawn`, `StakingOpenSet`, `Recovered`.

## Deploying

The owner deploys from their own wallet at **[useoravis.app/deploy/staking.html](https://useoravis.app/deploy/staking.html)**.
The page needs a browser wallet (MetaMask, Rabby, Coinbase Wallet or a wallet app's built-in browser) with a little
ETH on the target network for gas.

1. Connect the wallet and switch to Robinhood Chain (or the network where $ORVS lives).
2. Paste the $ORVS contract address. The page reads the token's name, symbol and decimals from the chain, so a
   wrong address shows up before anything is sent.
3. Choose the unstake cooldown (default 7 days) and the owner (default: the connected wallet).
4. Press **Deploy contract** and confirm in the wallet. The page waits for the block, reads the new contract back
   and shows its address.

Nothing on the page talks to an Oravis server: it reads the chain through the wallet and sends one transaction.

### Verifying the source

On the explorer, open the contract, choose **Verify & Publish** and the **Solidity (Standard JSON input)** method:

- compiler `v0.8.28+commit.7893614a`
- input file [`build/OravisStaking.standard-input.json`](build/OravisStaking.standard-input.json) (optimizer 200 runs,
  EVM `paris`)
- constructor arguments, if asked: the deploy page prints them after the deploy

The Standard JSON input holds only the files the contract imports, and compiling it reproduces the bytecode in
[`build/OravisStaking.json`](build/OravisStaking.json) byte for byte.

## Building and testing

```bash
cd contracts
npm ci
npm test          # 17 tests: staking, cooldowns, fee-on-transfer, owner limits
npm run build     # compiles, then writes build/ and public/deploy/OravisStaking.json
```

The compiler settings live in `hardhat.config.cjs`. If you change them, run `npm run build` and commit `build/` and
`public/deploy/OravisStaking.json` together, so the deploy page and the verification input stay in step.
Test-only contracts are in `src/test/` and are never deployed.
