// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/// @title Oravis $ORVS staking
/// @notice Stake $ORVS to climb the Oravis season tiers and to lock a stake for market proposals and
/// builder codes. The contract pays no rewards: staking is utility, not yield.
///
/// Rules, all enforced on chain:
/// - Only the staker can move their tokens out. `withdraw` always sends to `msg.sender`.
/// - Unstaking takes two steps. `requestUnstake` moves tokens into a cooldown, `withdraw` releases them
///   once the cooldown has passed. The cooldown is fixed at deploy time (at most 30 days) and cannot change.
/// - The owner can pause new stakes and recover tokens that were sent here by mistake. The owner can never
///   take staked or cooling $ORVS, and pausing never blocks `requestUnstake`, `cancelUnstake` or `withdraw`.
/// - Fee-on-transfer tokens are credited with the amount that actually arrived. Rebasing tokens are not supported.
contract OravisStaking is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using SafeCast for uint256;

    struct Position {
        uint128 staked; // counts toward tiers and proposal locks
        uint128 cooling; // requested out, waiting for the cooldown
        uint64 unlockAt; // when `cooling` can be withdrawn
        uint64 since; // when the current stake started (0 when nothing is staked)
    }

    /// @notice Longest cooldown the deployer may choose.
    uint64 public constant MAX_COOLDOWN = 30 days;

    /// @notice The staked token ($ORVS).
    IERC20 public immutable token;
    /// @notice Seconds between `requestUnstake` and `withdraw`.
    uint64 public immutable cooldown;

    /// @notice Sum of every staked balance.
    uint256 public totalStaked;
    /// @notice Sum of every balance in cooldown.
    uint256 public totalCooling;
    /// @notice New stakes are accepted while this is true.
    bool public stakingOpen = true;

    mapping(address account => Position) private _positions;

    event Staked(address indexed account, uint256 amount, uint256 staked);
    event UnstakeRequested(address indexed account, uint256 amount, uint256 cooling, uint64 unlockAt);
    event UnstakeCancelled(address indexed account, uint256 amount, uint256 staked);
    event Withdrawn(address indexed account, uint256 amount);
    event StakingOpenSet(bool open);
    event Recovered(address indexed token, address indexed to, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error CooldownTooLong(uint64 cooldown, uint64 max);
    error StakingClosed();
    error InsufficientStake(uint256 staked, uint256 requested);
    error NothingToWithdraw();
    error NothingCooling();
    error StillCooling(uint64 unlockAt);
    error ExceedsSurplus(uint256 surplus, uint256 requested);

    /// @param token_ The $ORVS token address.
    /// @param cooldown_ Unstake cooldown in seconds, at most `MAX_COOLDOWN`.
    /// @param owner_ The account that can pause new stakes and recover stray tokens.
    constructor(IERC20 token_, uint64 cooldown_, address owner_) Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        if (cooldown_ > MAX_COOLDOWN) revert CooldownTooLong(cooldown_, MAX_COOLDOWN);
        token = token_;
        cooldown = cooldown_;
    }

    // ------------------------------------------------------------------ staker actions

    /// @notice Stake `amount` of $ORVS. Approve this contract for `amount` first.
    function stake(uint256 amount) external nonReentrant {
        if (!stakingOpen) revert StakingClosed();
        if (amount == 0) revert ZeroAmount();

        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - before;
        if (received == 0) revert ZeroAmount();

        Position storage p = _positions[msg.sender];
        if (p.staked == 0) p.since = uint64(block.timestamp);
        uint256 staked = uint256(p.staked) + received;
        p.staked = staked.toUint128();
        totalStaked += received;

        emit Staked(msg.sender, received, staked);
    }

    /// @notice Move `amount` from staked into the cooldown. A new request restarts the cooldown for
    /// everything that is cooling.
    function requestUnstake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        Position storage p = _positions[msg.sender];
        if (amount > p.staked) revert InsufficientStake(p.staked, amount);

        uint256 staked = uint256(p.staked) - amount;
        uint256 cooling = uint256(p.cooling) + amount;
        p.staked = staked.toUint128();
        p.cooling = cooling.toUint128();
        if (staked == 0) p.since = 0;
        uint64 unlockAt = uint64(block.timestamp) + cooldown;
        p.unlockAt = unlockAt;
        totalStaked -= amount;
        totalCooling += amount;

        emit UnstakeRequested(msg.sender, amount, cooling, unlockAt);
    }

    /// @notice Put everything that is cooling back into the stake.
    function cancelUnstake() external nonReentrant {
        Position storage p = _positions[msg.sender];
        uint256 amount = p.cooling;
        if (amount == 0) revert NothingCooling();

        if (p.staked == 0) p.since = uint64(block.timestamp);
        uint256 staked = uint256(p.staked) + amount;
        p.staked = staked.toUint128();
        p.cooling = 0;
        p.unlockAt = 0;
        totalCooling -= amount;
        totalStaked += amount;

        emit UnstakeCancelled(msg.sender, amount, staked);
    }

    /// @notice Send everything whose cooldown has passed back to the caller.
    function withdraw() external nonReentrant {
        Position storage p = _positions[msg.sender];
        uint256 amount = p.cooling;
        if (amount == 0) revert NothingToWithdraw();
        if (block.timestamp < p.unlockAt) revert StillCooling(p.unlockAt);

        p.cooling = 0;
        p.unlockAt = 0;
        totalCooling -= amount;
        token.safeTransfer(msg.sender, amount);

        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------ views

    /// @notice Staked balance of `account`: what the site counts toward tiers and proposal locks.
    function stakedOf(address account) external view returns (uint256) {
        return _positions[account].staked;
    }

    /// @notice Full position of `account`.
    function positionOf(address account)
        external
        view
        returns (uint256 staked, uint256 cooling, uint64 unlockAt, uint64 since)
    {
        Position memory p = _positions[account];
        return (p.staked, p.cooling, p.unlockAt, p.since);
    }

    /// @notice $ORVS held here beyond what stakers own (for example tokens sent without `stake`).
    function surplus() public view returns (uint256) {
        uint256 owed = totalStaked + totalCooling;
        uint256 balance = token.balanceOf(address(this));
        return balance > owed ? balance - owed : 0;
    }

    // ------------------------------------------------------------------ owner

    /// @notice Open or pause new stakes. Unstaking and withdrawals are never paused.
    function setStakingOpen(bool open) external onlyOwner {
        stakingOpen = open;
        emit StakingOpenSet(open);
    }

    /// @notice Recover tokens sent here by mistake. For $ORVS only the surplus can leave, never a stake.
    function recover(IERC20 stray, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (address(stray) == address(token)) {
            uint256 free = surplus();
            if (amount > free) revert ExceedsSurplus(free, amount);
        }
        stray.safeTransfer(to, amount);
        emit Recovered(address(stray), to, amount);
    }
}
