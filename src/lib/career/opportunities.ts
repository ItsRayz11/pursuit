/**
 * Work mode opportunities beyond jobs (ported from web3-career-hub): curated grants, scholarships and funds, curated ambassador and
 * community programs, and the rules that pick collaboration posts (ambassador, KOL, moderator, partnership, grant) out of the feed.
 * The curated lists are hand-picked links copied from that app; amounts and deadlines change, so the page tells people to check
 * each program's own site.
 */
export type Funding = { id: string; title: string; organization: string; type: string; region: string; description: string; url: string; tags: string[]; deadline: string; amount: string };
export type Program = { id: string; title: string; organization: string; type: string; description: string; url: string; tags: string[] };

export const FUNDING: Funding[] = [
  {
    "id": "eth_foundation",
    "title": "Ethereum Foundation Grants",
    "organization": "Ethereum Foundation",
    "type": "Grant",
    "region": "Global",
    "description": "Ecosystem grants for research, development, and community projects contributing to the Ethereum ecosystem.",
    "url": "https://ethereum.foundation/grants",
    "tags": [
      "Ethereum",
      "Web3",
      "Research",
      "Development"
    ],
    "deadline": "Rolling",
    "amount": "Varies"
  },
  {
    "id": "near_grants",
    "title": "NEAR Foundation Grants",
    "organization": "NEAR Foundation",
    "type": "Grant",
    "region": "Global",
    "description": "Funding for projects building on NEAR Protocol — open to individuals and teams worldwide.",
    "url": "https://near.foundation/grants",
    "tags": [
      "NEAR",
      "Blockchain",
      "DeFi"
    ],
    "deadline": "Rolling",
    "amount": "Varies"
  },
  {
    "id": "gitcoin",
    "title": "Gitcoin Grants",
    "organization": "Gitcoin",
    "type": "Grant",
    "region": "Global",
    "description": "Quadratic funding rounds for open source Web3 projects. Multiple rounds per year, open to everyone.",
    "url": "https://grants.gitcoin.co",
    "tags": [
      "Open Source",
      "Web3",
      "Funding"
    ],
    "deadline": "Per round",
    "amount": "Community funded"
  },
  {
    "id": "filecoin_foundation",
    "title": "Filecoin Foundation Grants",
    "organization": "Filecoin Foundation",
    "type": "Grant",
    "region": "Global",
    "description": "Supporting development, education, and community building for decentralized storage.",
    "url": "https://fil.org/grants",
    "tags": [
      "Filecoin",
      "Storage",
      "Web3"
    ],
    "deadline": "Rolling",
    "amount": "Up to $50K"
  },
  {
    "id": "web3_foundation",
    "title": "Web3 Foundation Grants",
    "organization": "Web3 Foundation (Polkadot)",
    "type": "Grant",
    "region": "Global",
    "description": "Research and development grants for the Polkadot/Kusama ecosystem. Open to developers worldwide.",
    "url": "https://grants.web3.foundation",
    "tags": [
      "Polkadot",
      "Rust",
      "Substrate"
    ],
    "deadline": "Rolling",
    "amount": "Up to $100K"
  },
  {
    "id": "solana_foundation",
    "title": "Solana Foundation Grants",
    "organization": "Solana Foundation",
    "type": "Grant",
    "region": "Global",
    "description": "Grants for developers and researchers building on the Solana blockchain.",
    "url": "https://solana.foundation/grants",
    "tags": [
      "Solana",
      "Rust",
      "DeFi",
      "NFT"
    ],
    "deadline": "Rolling",
    "amount": "Varies"
  },
  {
    "id": "chainlink_grants",
    "title": "Chainlink Grants Program",
    "organization": "Chainlink Labs",
    "type": "Grant",
    "region": "Global",
    "description": "Funding for projects using Chainlink oracles — academic research, tooling, and DeFi integrations.",
    "url": "https://chain.link/community/grants",
    "tags": [
      "Chainlink",
      "Oracles",
      "DeFi",
      "Research"
    ],
    "deadline": "Rolling",
    "amount": "Varies"
  },
  {
    "id": "aave_grants",
    "title": "Aave Grants DAO",
    "organization": "Aave",
    "type": "Grant",
    "region": "Global",
    "description": "Community-run grants for projects building on or integrating with the Aave protocol.",
    "url": "https://aavegrants.org",
    "tags": [
      "Aave",
      "DeFi",
      "Lending",
      "Ethereum"
    ],
    "deadline": "Rolling",
    "amount": "Up to $50K"
  },
  {
    "id": "avalanche_grants",
    "title": "Avalanche Foundation Grants",
    "organization": "Avalanche Foundation",
    "type": "Grant",
    "region": "Global",
    "description": "Blizzard Fund and ecosystem grants for builders on Avalanche. Accepts applications from Asia/Pakistan.",
    "url": "https://www.avax.network/grants",
    "tags": [
      "Avalanche",
      "AVAX",
      "DeFi",
      "NFT"
    ],
    "deadline": "Rolling",
    "amount": "Varies"
  },
  {
    "id": "dfinity_grants",
    "title": "DFINITY Developer Grants",
    "organization": "DFINITY / Internet Computer",
    "type": "Grant",
    "region": "Global",
    "description": "Grants for developers building on the Internet Computer Protocol (ICP). Open to global applicants.",
    "url": "https://dfinity.org/grants",
    "tags": [
      "ICP",
      "Internet Computer",
      "Web3",
      "DeFi"
    ],
    "deadline": "Rolling",
    "amount": "Up to $25K"
  },
  {
    "id": "compound_grants",
    "title": "Compound Grants",
    "organization": "Compound",
    "type": "Grant",
    "region": "Global",
    "description": "Community-driven grants for projects that benefit the Compound protocol.",
    "url": "https://compoundgrants.org",
    "tags": [
      "DeFi",
      "Lending",
      "Ethereum"
    ],
    "deadline": "Rolling",
    "amount": "Up to $150K"
  },
  {
    "id": "uniswap_grants",
    "title": "Uniswap Grants Program",
    "organization": "Uniswap Foundation",
    "type": "Grant",
    "region": "Global",
    "description": "Funding research, development, and community projects in the Uniswap ecosystem.",
    "url": "https://uniswapfoundation.org",
    "tags": [
      "Uniswap",
      "DeFi",
      "AMM"
    ],
    "deadline": "Rolling",
    "amount": "Varies"
  },
  {
    "id": "hec_pakistan",
    "title": "HEC Scholarships & Grants",
    "organization": "Higher Education Commission Pakistan",
    "type": "Scholarship",
    "region": "Pakistan",
    "description": "Pakistan HEC offers indigenous, overseas, and need-based scholarships for Pakistani students and researchers.",
    "url": "https://www.hec.gov.pk/english/scholarshipsgrants/Pages/default.aspx",
    "tags": [
      "Pakistan",
      "Academic",
      "Research",
      "HEC"
    ],
    "deadline": "Per program",
    "amount": "Full funding"
  },
  {
    "id": "ignite_pakistan",
    "title": "Ignite National Technology Fund",
    "organization": "Ministry of IT, Pakistan",
    "type": "Grant",
    "region": "Pakistan",
    "description": "Pakistan government fund for tech startups, R&D projects, and digital innovation — including blockchain and Web3.",
    "url": "https://ignite.org.pk/funding",
    "tags": [
      "Pakistan",
      "Tech",
      "Startup",
      "Blockchain",
      "Government"
    ],
    "deadline": "Per round",
    "amount": "Varies"
  },
  {
    "id": "pseb_grants",
    "title": "PSEB Freelancer & Startup Support",
    "organization": "Pakistan Software Export Board",
    "type": "Fund",
    "region": "Pakistan",
    "description": "PSEB supports Pakistani freelancers and software companies with grants, training, and export facilitation.",
    "url": "https://www.pseb.org.pk",
    "tags": [
      "Pakistan",
      "Freelance",
      "Software",
      "Export",
      "PSEB"
    ],
    "deadline": "Rolling",
    "amount": "Varies"
  },
  {
    "id": "google_dev_expert",
    "title": "Google Developer Expert Program",
    "organization": "Google",
    "type": "Fellowship",
    "region": "Asia / Global",
    "description": "Recognition and support program for expert developers. Benefits include Google Cloud credits, speaking opportunities, and access to events.",
    "url": "https://developers.google.com/community/experts",
    "tags": [
      "Google",
      "Developer",
      "Cloud",
      "Asia"
    ],
    "deadline": "Rolling",
    "amount": "Credits + benefits"
  },
  {
    "id": "binance_labs",
    "title": "Binance Labs Incubation",
    "organization": "Binance Labs",
    "type": "Grant",
    "region": "Asia / Global",
    "description": "Equity-free incubation + funding for early-stage Web3 projects. Strong Asia presence, open to Pakistan.",
    "url": "https://labs.binance.com",
    "tags": [
      "Binance",
      "Web3",
      "Incubation",
      "Asia",
      "Blockchain"
    ],
    "deadline": "Per cohort",
    "amount": "Up to $500K"
  },
  {
    "id": "vet_scholarship_search",
    "title": "Veterinary Scholarships Database",
    "organization": "AVMA / VIN Foundation",
    "type": "Scholarship",
    "region": "Global",
    "description": "Database of veterinary scholarships, fellowships, and financial aid for vet students globally.",
    "url": "https://www.avma.org/education/additional-financial-resources",
    "tags": [
      "Veterinary",
      "Academic",
      "Fellowship"
    ],
    "deadline": "Per program",
    "amount": "Varies"
  },
  {
    "id": "content_creator_fund",
    "title": "Creator Economy Grants",
    "organization": "Various Platforms",
    "type": "Fund",
    "region": "Global",
    "description": "YouTube Creator Grants, TikTok Creator Fund, and Patreon Creator Fellowship for content creators worldwide.",
    "url": "https://www.youtube.com/creators",
    "tags": [
      "Content Creation",
      "YouTube",
      "Creator"
    ],
    "deadline": "Per program",
    "amount": "Varies"
  }
];

export const PROGRAMS: Program[] = [
  {
    "id": "layer3_quests",
    "title": "Layer3 Ambassador Program",
    "organization": "Layer3",
    "type": "Ambassador",
    "description": "Complete Web3 quests, earn rewards, and become a Layer3 ambassador. Open to everyone globally including Pakistan.",
    "url": "https://layer3.xyz",
    "tags": [
      "Web3",
      "Quests",
      "Rewards",
      "Ambassador"
    ]
  },
  {
    "id": "galxe_ambassador",
    "title": "Galxe Ambassador Program",
    "organization": "Galxe (formerly Project Galaxy)",
    "type": "Ambassador",
    "description": "Join the Galxe ambassador network — help grow Web3 communities, earn credentials and rewards. Remote, global.",
    "url": "https://galxe.com",
    "tags": [
      "Galxe",
      "Web3",
      "Community",
      "NFT"
    ]
  },
  {
    "id": "binance_angel",
    "title": "Binance Angels Program",
    "organization": "Binance",
    "type": "Community",
    "description": "Volunteer community program for Binance. Help users, moderate communities, earn rewards. Pakistan-friendly.",
    "url": "https://www.binance.com/en/binance-angels",
    "tags": [
      "Binance",
      "Community",
      "Volunteer",
      "Crypto"
    ]
  },
  {
    "id": "chainlink_advocates",
    "title": "Chainlink Developer Advocates",
    "organization": "Chainlink Labs",
    "type": "Ambassador",
    "description": "Become a Chainlink developer advocate. Create content, build demos, speak at events. Paid program, remote.",
    "url": "https://chain.link/community/advocates",
    "tags": [
      "Chainlink",
      "Developer",
      "Content",
      "Paid"
    ]
  },
  {
    "id": "polygon_advocates",
    "title": "Polygon Advocates Program",
    "organization": "Polygon",
    "type": "Ambassador",
    "description": "Official ambassador program for Polygon. Organize events, create educational content, grow local Web3 communities.",
    "url": "https://polygon.technology/community",
    "tags": [
      "Polygon",
      "MATIC",
      "Community",
      "Events"
    ]
  },
  {
    "id": "near_community",
    "title": "NEAR Community Guilds",
    "organization": "NEAR Protocol",
    "type": "Community",
    "description": "Join or create a NEAR Guild — earn rewards for community building, education, and content creation. Remote.",
    "url": "https://near.org/guilds",
    "tags": [
      "NEAR",
      "Guild",
      "Community",
      "Grants"
    ]
  },
  {
    "id": "debank_kol",
    "title": "DeBank KOL Program",
    "organization": "DeBank",
    "type": "KOL",
    "description": "Key Opinion Leader program for DeFi/Web3 creators. Share insights, grow your audience, earn rewards.",
    "url": "https://debank.com",
    "tags": [
      "DeFi",
      "KOL",
      "Content",
      "Web3"
    ]
  },
  {
    "id": "coinmarketcap_airdrop",
    "title": "CoinMarketCap Content Creator",
    "organization": "CoinMarketCap",
    "type": "Content Creator",
    "description": "Write crypto content, reviews, and analysis for CoinMarketCap. Open to global writers including Pakistan.",
    "url": "https://coinmarketcap.com/community",
    "tags": [
      "Writing",
      "Crypto",
      "Content",
      "CMC"
    ]
  }
];

/** Phrases that mark a collaboration rather than an ordinary job. */
const COLLAB_TERMS = "ambassador|kol|influencer|community manager|community (?:lead|role|position|head|director|builder)|advocate|moderator|content creator|partnership|growth hacker|grants?|brand (?:rep|ambassador|partner)";
export const COLLAB_PATTERN = new RegExp(`\\b(?:${COLLAB_TERMS})\\b`, "i");
export const isCollab = (text: string) => COLLAB_PATTERN.test(text);

/** The same test as a Postgres regex (\m and \M are word boundaries there); use it with ~*. */
export const COLLAB_SQL_REGEX = `\\m(${COLLAB_TERMS})\\M`;
/** Source prefix of posts from the collab channels. They are offers, not jobs, so job search and Discover leave them out. */
export const COLLAB_SOURCE_PREFIX = "Telegram collab · ";

export function collabType(text: string): string {
  const t = text.toLowerCase();
  if (t.includes("ambassador")) return "Ambassador";
  if (/\bkol\b|influencer|key opinion/.test(t)) return "KOL";
  if (t.includes("moderator")) return "Moderator";
  if (t.includes("creator") || t.includes("content")) return "Content creator";
  if (t.includes("partner")) return "Partnership";
  if (/\bgrants?\b/.test(t)) return "Grant";
  if (/community|guild|advocate/.test(t)) return "Community";
  return "Collaboration";
}
