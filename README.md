# ShapeShift Backend

The ShapeShift swap service, in a Yarn workspace driven by Turborepo.

## Architecture

```
shapeshift-backend/
├── apps/
│   └── swap-service/          # Swap microservice (Prisma client generated into src/prisma/generated)
├── prisma/
│   ├── schema/                # Prisma schema files
│   └── migrations/            # Shared migration history
├── turbo.json                 # Turborepo configuration
├── package.json               # Root package.json
└── docker-compose.yml         # Docker Compose for development
```

## Services

### Swap Service (`apps/swap-service`)

- **Port**: 3001
- **Purpose**: Handles swaps and WebSocket connections
- **Database**: PostgreSQL
- **API**: `/swaps/*`
- **WebSocket**: Real-time updates

### Partner accounts (`apps/swap-service/src/account`)

Email accounts for the affiliate dashboard, under `/v1/account/*`. An account only holds a profile and a link to a wallet: affiliates, fees, members and payouts are unchanged and still require the wallet's SIWE signature.

- Account requests send the session in `x-account-token`, because `Authorization` carries the SIWE token.
- `ACCOUNT_AUTH_SECRET` (32+ characters) is required.
- There are no passwords. A login link is emailed, works once and lasts 10 minutes; opening it verifies the email and creates the account the first time. It points to `ACCOUNT_DASHBOARD_URL`.
- No email provider is configured yet. Sending fails unless `ACCOUNT_LINKS_IN_LOGS=true`, which prints links in the logs and is for local development only.
- Limits per email, stored in `partner_limits`: one login link a minute and 10 a day.

## Getting Started

### Prerequisites

- Node.js 22+
- Yarn 4+
- Docker (for containerized development)

### Installation

1. **Copy the environment variables** (see [Environment Variables](#environment-variables))

2. **Install dependencies**:

   ```bash
   yarn install
   ```

3. **Build**:
   ```bash
   yarn build
   ```

### Development

#### Option 1: Docker Development (recommended)

```bash
# Start all services
docker-compose up -d

# View logs
docker-compose logs -f

# View logs for a specific service
docker-compose logs -f swap-service db
```

#### Option 2: Local Development

```bash
yarn start:dev
```

### Available Scripts

#### Root Level

- `yarn build` - Build all apps (runs `db:generate` first)
- `yarn start:dev` - Start the swap service in watch mode
- `yarn test` - Run tests
- `yarn lint` - Lint all apps
- `yarn db:generate` - Generate Prisma client
- `yarn db:migrate` - Deploy pending migrations
- `yarn db:migrate:status` - Check migration state against a database
- `yarn db:migrate:create <name>` - Create a new migration (see below)
- `yarn db:studio` - Open Prisma Studio
- `yarn clean` - Clean all builds and node_modules

## Database Migrations

All migrations are managed from the root using a shared Prisma schema at `prisma/schema/`.

### Creating a new migration

1. Update the relevant schema file in `prisma/schema/`

2. Start a fresh local DB and apply existing migrations as baseline:

   ```bash
   docker-compose down -v && docker-compose up -d db
   DATABASE_URL="postgresql://postgres:password@localhost:5432/microservices" yarn db:migrate
   ```

3. Generate the migration (creates the file without applying it):

   ```bash
   DATABASE_URL="postgresql://postgres:password@localhost:5432/microservices" yarn db:migrate:create <migration_name>
   ```

4. Review the generated SQL in `prisma/migrations/<timestamp>_<name>/migration.sql`

5. Apply and test locally:

   ```bash
   DATABASE_URL="postgresql://postgres:password@localhost:5432/microservices" yarn db:migrate
   ```

6. Commit and open a PR — production migrations are applied automatically on deployment.

### Validating migration state against a database

```bash
DATABASE_URL="postgresql://..." yarn db:migrate:status
```

## Deployment

The swap service is deployed to the `microservices` [Railway](https://railway.com/) project: `develop` to the `develop` environment and `main` to `production`. The service is declared in [`.railway/railway.ts`](.railway/railway.ts), and the `Railway Config` workflow runs `railway config apply` on every push to those branches. The file is a partial that owns only the swap service, so the Postgres databases stay out of it. Service variables and custom domains are managed in the Railway dashboard, not in `.railway/railway.ts`.

Preview changes locally before merging:

```bash
RAILWAY_PROJECT_ID=df5fb57b-b50c-4705-a462-c06b0cec3ac4 railway config plan --environment develop
```

## API Documentation

### Swap Service Endpoints

```
POST   /swaps                    # Create swap
GET    /swaps                    # Get all swaps
GET    /swaps/:swapId            # Get swap by ID
GET    /swaps/user/:userId       # Get swaps by user
PUT    /swaps/:swapId            # Update swap
```

## Environment Variables

Copy the swap service's example `.env` and fill in the required values:

```bash
cp apps/swap-service/.env.example apps/swap-service/.env
```

Refer to `apps/swap-service/.env.example` for the full list of required variables.

## Contributing

1. Create a feature branch
2. Make your changes
3. Run tests: `yarn test`
4. Run linting: `yarn lint`
5. Submit a pull request

## Troubleshooting

### Common Issues

1. **Port conflicts**: Make sure port 3001 is available
2. **Database issues**: Run `yarn db:generate` then `DATABASE_URL="..." yarn db:migrate`
3. **Build issues**: Clean and rebuild: `yarn clean && yarn build`
