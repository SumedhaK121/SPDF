/**
 * API Configuration
 * NOTE: In demo mode, this is NOT called.
 * It provides placeholder endpoints and configuration for future company API integration.
 */

export const apiConfig = {
  BASE_URL: 'https://svpoultry-api-ewfrcxbvbtamcuhe.centralindia-01.azurewebsites.net/api',
  TIMEOUT_MS: 15000,
  HEADERS: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'X-Client-App': 'SPBF-Mobile-Demo',
  },
  ENDPOINTS: {
    LOGIN: '/Login/LoginUser',
    BRANCHES: '/branches',
    SUPERVISORS: '/supervisors',
    FARMS: '/Dailytransaction/GetFarms',
    MORTALITY_REASONS: '/Dailytransaction/MortalityReason',
    HEADER_DETAILS: '/Dailytransaction/HeaderDetails',
    FEED_TOTALS: '/Dailytransaction/FarmTotalFeeds',
    BATCHES: '/batches',
    FEED_LEDGER: '/feed/ledger',
    TRANSACTIONS: '/daily-transactions',
    SAVE_DAILY_ENTRY: '/Dailytransaction/SaveDailyEntry',
    BROILER_RECORDS: '/Dailytransaction/BroilerRecords',
  },
};

export default apiConfig;
