module.exports = {
  testEnvironment: 'node',
  testMatch: [
    '<rootDir>/apps/*/src/__tests__/*.test.ts',
    '<rootDir>/apps/user-service/src/onramper/*.test.ts',
    '<rootDir>/apps/user-service/src/banxa/*.test.ts',
    '<rootDir>/packages/shared-utils/src/auth/client-ip.test.ts',
  ],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleNameMapper: {
    '^@shapeshift/prisma$': '<rootDir>/packages/prisma/src',
    '^@shapeshift/shared-utils$': '<rootDir>/packages/shared-utils/src',
    '^@shapeshift/shared-types$': '<rootDir>/packages/shared-types/src',
  },
}
