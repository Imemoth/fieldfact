import { seedDemo } from '../scripts/seed-data';

export default async function globalSetup() {
  await seedDemo({ quiet: true });
}
