import { seedLoad } from '../../scripts/seed-load';

export default async function globalSetup() {
  await seedLoad();
}
