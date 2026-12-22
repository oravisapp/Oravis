// Navigation map shared by the header, the More menu, the mobile menu and the search palette.
export const CORE = [
  { href: '/feed', label: 'Feeds', icon: 'feed', desc: 'Signed posts from verified wallets' },
  { href: '/stake', label: 'Stake', icon: 'stake', desc: 'Stake $ORVS · tiers & unlocks' },
  { href: '/markets', label: 'Markets', icon: 'markets', desc: 'Live outcome books' },
  { href: '/agents', label: 'Agents', icon: 'agents', desc: 'Autonomous signal agents' },
  { href: '/vault', label: 'Vault', icon: 'vault', desc: 'Liquidity vault' },
  { href: '/portfolio', label: 'Portfolio', icon: 'portfolio', desc: 'Wallet, outcomes & perps' },
];

export const DESKS = [
  { href: '/precompiles', label: 'Chain Studio', icon: 'cpu', desc: 'Plain English to Robinhood Chain RPC reads' },
  { href: '/dark-pool', label: 'Dark Pool', icon: 'moon', desc: 'Sealed-bid outcome book', soon: true },
  { href: '/duels', label: 'PvP Duels', icon: 'swords', desc: '1v1 signed calls · settled on live books' },
  { href: '/zero-loss', label: 'Zero-Loss Parlays', icon: 'shieldCheck', desc: 'Principal-protected jackpots', soon: true },
  { href: '/range', label: 'Range Curves', icon: 'range', desc: 'Continuous probability from live buckets' },
  { href: '/privacy', label: 'Privacy', icon: 'eyeOff', desc: 'Shielded balances & Ghost mode', soon: true },
  { href: '/arbitrage', label: 'Arbitrage', icon: 'scale', desc: 'Dutch-book partition arb scanner' },
  { href: '/hunt', label: 'Whale Hunt', icon: 'crosshair', desc: 'Liquidation cliffs & touch odds' },
  { href: '/hedge', label: 'Perp Hedger', icon: 'shield', desc: 'Perp cliff shields via outcome rails' },
];

export const ECO = [
  { href: '/builders', label: 'Builder Codes', icon: 'codeBox', desc: 'Fee codes, Action Links & embeds' },
  { href: '/profile', label: 'My Profile', icon: 'user', desc: 'Avatar, @handle & wallet activity' },
  { href: '/leaderboard', label: 'Leaderboard', icon: 'podium', desc: 'Ranked outcome PnL & whale tape' },
  { href: '/makers', label: 'Maker Arena', icon: 'bank', desc: 'Competing quote engines for slips' },
  { href: '/points', label: 'Season 1 Points', icon: 'medal', desc: 'Tiers, rebates & referrals' },
  { href: '/vote', label: 'Holder Vote', icon: 'vote', desc: '$ORVS holders pick what ships next' },
  { href: '/create', label: 'Builder Studio', icon: 'plusSquare', desc: 'Propose markets · community votes' },
  { href: '/mcp', label: 'MCP Server', icon: 'terminal', desc: 'Streamable MCP for AI agents' },
  { href: '/developers', label: 'Developers', icon: 'hexagon', desc: 'REST, SSE & MCP reference' },
];

export const ALL = [...CORE, ...DESKS, ...ECO];
