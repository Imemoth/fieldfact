/**
 * Demóadatok betöltése a HELYI EMULÁTORBA (szintetikus adatok, D-21).
 *   npm run seed   – törli az emulátor adatait és újratölti. Jelszó: Demo1234!
 */
import { seedDemo } from './seed-data';

await seedDemo();
process.exit(0);
