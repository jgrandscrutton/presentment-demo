// The storefront's plan catalogue: fixed monthly plans with contract lengths, and pay-as-you-go plans.
// Read by the plan routes, the device pages and storefront-quote.js. Prices are in pounds.
const contractLengths = [
  { id: '1month',  label: '1-month rolling', months: 1,  discountPct: 0  },
  { id: '12month', label: '12-month fixed',  months: 12, discountPct: 5  },
  { id: '24month', label: '24-month fixed',  months: 24, discountPct: 10 },
];

const fixedPlans = [
  {
    id: 'basic',
    type: 'fixed',
    subType: 'basic',
    name: 'Basic',
    tagline: 'Everything you need, nothing you don\'t.',
    description: 'The Basic plan is ideal for lighter users who primarily use Wi-Fi and need mobile data as a backup. With 5GB of data, unlimited calls and texts, and 5G connectivity, it covers everyday essentials at an affordable monthly price. Pair it with a 12 or 24-month contract to save even more.',
    emoji: '📶',
    badge: null,
    badgeGold: false,
    baseMonthlyPrice: 8,
    features: [
      '5GB data',
      'Unlimited calls & texts',
      '5G ready',
      'Wi-Fi calling',
    ],
    contractLengths,
  },
  {
    id: 'standard',
    type: 'fixed',
    subType: 'standard',
    name: 'Standard',
    tagline: 'Room to breathe for everyday users.',
    description: 'The Standard plan gives you 25GB of data — plenty for streaming, social media, and staying connected on the go. With roaming in 30+ countries and Wi-Fi calling included, it\'s our most popular choice for everyday smartphone users who want reliable coverage without paying for unlimited.',
    emoji: '📡',
    badge: 'Most popular',
    badgeGold: false,
    baseMonthlyPrice: 20,
    features: [
      '25GB data',
      'Unlimited calls & texts',
      '5G ready',
      'Roam in 30+ countries',
      'Wi-Fi calling',
    ],
    contractLengths,
  },
  {
    id: 'unlimited',
    type: 'fixed',
    subType: 'unlimited',
    name: 'Unlimited',
    tagline: 'Go all in. No limits, ever.',
    description: 'The Unlimited plan is for power users who demand the best. Stream in HD, hotspot your laptop, and roam across 60+ countries — all without watching a data counter. Priority 5G access means you stay fast even in busy areas, and data rollover means nothing goes to waste.',
    emoji: '♾️',
    badge: null,
    badgeGold: false,
    baseMonthlyPrice: 35,
    features: [
      'Unlimited data (priority)',
      'Unlimited calls & texts',
      '5G ready',
      'Roam in 60+ countries',
      'Personal hotspot',
      'Wi-Fi calling',
      'Data rollover',
    ],
    contractLengths,
  },
];

const paygPlans = [
  {
    id: 'variable',
    type: 'payg',
    subType: 'variable',
    name: 'Variable Monthly',
    tagline: 'Pay for exactly what you use, post-paid.',
    description: 'No fixed monthly charge. Your usage is tracked throughout the month — calls, texts, and data — and a single bill is generated at month end. Only pay for what you actually use. Ideal for low-usage months or as a flexible fallback with no commitment required.',
    emoji: '📊',
    badge: null,
    badgeGold: false,
    baseMonthlyPrice: null,
    typicalMonthlyAmount: 20,
    rates: {
      callsPerMin: '3p',
      texts: '2p',
      dataPerMB: '1p',
      dataPerGB: '£10',
    },
    howItWorks: [
      'Use your phone as normal throughout the month — calls, texts, and data are all tracked.',
      'At the end of each month we tally your total usage and calculate your bill.',
      'A single itemised bill is sent to you — pay securely online.',
    ],
    features: [
      'No fixed monthly charge',
      'Post-paid billing',
      'Calls from 3p/min',
      'Data from 1p/MB',
    ],
  },
  {
    id: 'autotopup',
    type: 'payg',
    subType: 'autotopup',
    name: 'Auto Top-up',
    tagline: 'Pre-paid credit, topped up automatically.',
    description: 'Start with a credit balance and never run out. Set a top-up threshold — when your balance drops below that amount, we automatically top it up to your chosen credit level using the payment method you saved. No bill at month end, no surprises. Total control over your spending.',
    emoji: '🔄',
    badge: 'No monthly bill',
    badgeGold: true,
    baseMonthlyPrice: null,
    topUpAmounts: [10, 20, 30, 50],
    thresholds: [5, 10, 15, 20],
    defaultTopUp: 20,
    defaultThreshold: 10,
    rates: {
      callsPerMin: '3p',
      texts: '2p',
      dataPerMB: '1p',
    },
    features: [
      'Pre-paid credit balance',
      'Never run out of credit',
      'Auto-refills at your threshold',
      'Calls from 3p/min',
    ],
  },
];

const allPlans = [...fixedPlans, ...paygPlans];

module.exports = { fixedPlans, paygPlans, allPlans };
