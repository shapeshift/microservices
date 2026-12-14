import { defineRailway, github, project, service } from 'railway/iac'

export const partial = 'microservices'

const branchByEnvironment: Record<string, string> = {
  production: 'main',
  develop: 'develop',
}

export default defineRailway((ctx) => {
  const environment = ctx.environment ?? ''

  const branch = branchByEnvironment[environment]
  if (!branch) throw new Error(`No swap-service deploy branch for Railway environment "${environment}"`)

  const swapService = service('swap-service', {
    source: github('shapeshift/microservices', { branch, checkSuites: true }),
    build: {
      builder: 'RAILPACK',
      buildCommand: 'yarn build',
      watchPatterns: ['yarn.lock', 'apps/swap-service/**', 'prisma/**'],
    },
    deploy: {
      preDeployCommand: ['yarn db:migrate'],
      startCommand: 'cd apps/swap-service && yarn start:prod',
      restartPolicyType: 'ALWAYS',
      multiRegionConfig: { 'us-west2': { numReplicas: 1 } },
    },
  })

  // railway@3.20.3 types lack `variables`, which the CLI reads; a non-literal skips the excess-property check
  const definition = { variables: { managed: false }, resources: [swapService] }

  return project('microservices', definition)
})
