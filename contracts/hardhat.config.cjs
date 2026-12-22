require('@nomicfoundation/hardhat-toolbox');

/** Compiler settings are part of the published build: keep them in step with build/ and the verify notes. */
module.exports = {
  solidity: {
    version: '0.8.28',
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris' },
  },
  paths: { sources: './src', tests: './test', cache: './cache', artifacts: './artifacts' },
};
