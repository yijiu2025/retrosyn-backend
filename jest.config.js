export default {
  testEnvironment: 'node',
  transform: {}, // ESM 下通常不需要 Babel 转译
  moduleNameMapper: {
    '^cookie$': '<rootDir>/scripts/jest/shims/cookie.cjs'
  },
  testMatch: ['**/src/__tests__/**/*.test.js', '**/scripts/**/*.test.js'],
  testPathIgnorePatterns: ['/node_modules/', '/\\.tmp-probe/', '/\\.tmp/'],
  modulePathIgnorePatterns: ['/\\.tmp-probe/', '/\\.tmp/'],
  collectCoverageFrom: [
    'src/api/**/*.js',
    'src/app/**/*.js',
    'src/framework/**/*.js',
    'src/utils/**/*.js',
    'src/shared/**/*.js',
    '!src/**/__tests__/**',
    '!src/**/*.test.js'
  ],
  coverageReporters: ['text-summary', 'json-summary'],
  coverageThreshold: {
    global: {
      branches: 38,
      functions: 39,
      lines: 41.5,
      statements: 41
    }
  }
};
