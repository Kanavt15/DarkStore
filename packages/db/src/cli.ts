import { createDatabase } from './client';
import { loadRootEnv, requireEnv } from './env';
import { migrateDatabase } from './migrate';
import { seedDemandHistory } from './seed/demand';
import { seedDatabase } from './seed/index';

loadRootEnv();
const url = requireEnv('DATABASE_URL');
const command = process.argv[2];

if (command === 'migrate') {
  await migrateDatabase(url);
  console.log('Migrations applied.');
} else if (command === 'seed') {
  const { db, pool } = createDatabase(url);
  try {
    const result = await seedDatabase(db, { demoPassword: requireEnv('DEMO_PASSWORD') });
    console.log(
      `Seeded "${result.storeName}": ${result.shelves} shelves, ${result.products} products, ` +
        `${result.users.length} demo users (${result.users.join(', ')}).`,
    );
    const history = await seedDemandHistory(db);
    console.log(`Demo sales history: ${history.units} made-up units over the last two weeks.`);
    console.log('Sign in with the DEMO_PASSWORD from .env.');
  } finally {
    await pool.end();
  }
} else {
  console.error('Usage: cli.ts <migrate|seed>');
  process.exitCode = 1;
}
