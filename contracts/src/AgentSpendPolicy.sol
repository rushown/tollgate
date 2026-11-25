// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title AgentSpendPolicy
/// @notice On-chain guardrails + audit trail for an AI agent's A2A payments.
///         The human owner sets limits; the agent (operator) must record every
///         payment here, and the call reverts if it would break a limit.
///         Payments themselves settle through HSP; this contract is the
///         verifiable budget/allowlist that judges and users can inspect.
contract AgentSpendPolicy {
    address public owner;
    address public pendingOwner;
    bool public paused;

    struct Limits { uint128 maxPerTx; uint128 maxPerDay; }

    mapping(address agent => Limits) public limits;
    mapping(address agent => mapping(uint256 day => uint256)) public spentOnDay;
    mapping(address agent => mapping(address payee => bool)) public payeeAllowed;
    mapping(bytes32 paymentRef => bool) public recorded;

    event LimitsSet(address indexed agent, uint128 maxPerTx, uint128 maxPerDay);
    event PayeeSet(address indexed agent, address indexed payee, bool allowed);
    event SpendRecorded(address indexed agent, address indexed payee, uint256 amount, bytes32 indexed paymentRef, bytes32 termsId);
    event Paused(bool paused);
    event OwnershipTransferStarted(address indexed from, address indexed to);
    event OwnershipTransferred(address indexed from, address indexed to);

    error NotOwner();
    error IsPaused();
    error NoLimits();
    error PayeeNotAllowed();
    error OverPerTx();
    error OverDaily();
    error AlreadyRecorded();
    error ZeroAmount();
    error ZeroAddress();

    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }

    constructor(address owner_) {
        if (owner_ == address(0)) revert ZeroAddress();
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    // ---------------- owner ----------------
    function setLimits(address agent, uint128 maxPerTx, uint128 maxPerDay) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        limits[agent] = Limits(maxPerTx, maxPerDay);
        emit LimitsSet(agent, maxPerTx, maxPerDay);
    }

    function setPayee(address agent, address payee, bool allowed) external onlyOwner {
        payeeAllowed[agent][payee] = allowed;
        emit PayeeSet(agent, payee, allowed);
    }

    /// @notice Kill switch: instantly stops all agent spending.
    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }

    function transferOwnership(address to) external onlyOwner { pendingOwner = to; emit OwnershipTransferStarted(owner, to); }
    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender; pendingOwner = address(0);
    }

    // ---------------- agent ----------------
    /// @notice View used by the agent before signing a mandate.
    function canSpend(address agent, address payee, uint256 amount) public view returns (bool ok, bytes4 reason) {
        if (paused) return (false, IsPaused.selector);
        Limits memory l = limits[agent];
        if (l.maxPerDay == 0) return (false, NoLimits.selector);
        if (amount == 0) return (false, ZeroAmount.selector);
        if (!payeeAllowed[agent][payee]) return (false, PayeeNotAllowed.selector);
        if (amount > l.maxPerTx) return (false, OverPerTx.selector);
        if (spentOnDay[agent][block.timestamp / 1 days] + amount > l.maxPerDay) return (false, OverDaily.selector);
        return (true, bytes4(0));
    }

    /// @notice Called by the agent (msg.sender) for each payment. Reverts if it breaks policy.
    function recordSpend(address payee, uint256 amount, bytes32 paymentRef, bytes32 termsId) external {
        (bool ok, bytes4 reason) = canSpend(msg.sender, payee, amount);
        if (!ok) assembly { mstore(0, reason) revert(0, 4) }
        if (recorded[paymentRef]) revert AlreadyRecorded();
        recorded[paymentRef] = true;
        spentOnDay[msg.sender][block.timestamp / 1 days] += amount;
        emit SpendRecorded(msg.sender, payee, amount, paymentRef, termsId);
    }
}
