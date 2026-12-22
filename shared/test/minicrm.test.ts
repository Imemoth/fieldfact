import { describe, expect, it } from 'vitest';
import {
  customerContactId,
  customerDisplayName,
  inSyncScope,
  mapTodo,
  parseAddress,
  parseDeadline,
  planClose,
  planUpsert,
  resolveTodoType,
  suggestPairing,
  todoDuration,
  workOrderDocId,
  type MapContext,
  type MiniCrmProject,
  type MiniCrmTodo,
  pairingNameKey,
  mapProjectWithoutTodo,
  workTypeLabel,
  workServices,
  MINICRM_SERVICES,
  MINICRM_WORK_TYPES,
  type ServiceRules,
} from '../src/minicrm';
import { zonedMs } from '../src/time';

// Anonimizált minta a valós MiniCRM Munkalap szerkezetéből (személyes adat nélkül).
const project: MiniCrmProject = {
  Id: '900001',
  CategoryId: '71',
  StatusId: '3615',
  ContactId: '500001',
  Serial_Number: 'ML-2026/000001',
  Tema7: '170001',
  IngatlanCime: '7621 Pécs, Minta utca 1-3',
  KozpontTipusa2: 'MARK 32',
  Name: 'X.Y._170001_ Kovács János (személynév – nem vehető át)',
};
const PERSONAL_COMMENT = 'Értesítendők:\nMinta Péter +36301234567 minta.peter@example.test';
const todo: MiniCrmTodo = {
  Id: '7000001',
  Status: 'Open',
  Deadline: '2027-01-12 08:00:00',
  UserId: '149663',
  Type: '827',
  Duration: '120',
  Comment: PERSONAL_COMMENT,
};
const ctx = (paired = true, contact: MapContext['contact'] = { Type: 'Business', Name: 'Minta Iskola Kft.' }): MapContext => ({
  contact,
  technicianFor: (id) => (paired && id === '149663' ? { id: 'tech-1', name: 'Teszt Technikus' } : null),
  minicrmUrl: 'https://r3.minicrm.hu/77784/#Project-71/900001',
});

describe('MiniCRM leképezés', () => {
  it('hatókör: csak 71-es kategória, „Telepítőhöz rendelve” státusz', () => {
    expect(inSyncScope({ CategoryId: '71', StatusId: '3615' })).toBe(true);
    expect(inSyncScope({ CategoryId: '71', StatusId: '3616' })).toBe(false); // GPS-ág
    expect(inSyncScope({ CategoryId: '73', StatusId: '3615' })).toBe(false);
  });

  it('teendőtípus id és név alapján, adminisztratív típus kimarad', () => {
    expect(resolveTodoType('827')).toEqual({ id: '827', name: 'Javítás' });
    expect(resolveTodoType('karbantartás')).toEqual({ id: '826', name: 'Karbantartás' });
    expect(resolveTodoType('868')).toBeNull(); // Számlázandó munkalap
  });

  it('cím bontása', () => {
    expect(parseAddress('7621 Pécs, Papnövelde utca 1-3')).toEqual({ postalCode: '7621', city: 'Pécs', street: 'Papnövelde utca 1-3' });
    expect(parseAddress('2120 Dunakeszi Pallag utca 9.')).toEqual({ postalCode: '2120', city: 'Dunakeszi', street: 'Pallag utca 9.' });
    expect(parseAddress('Magyarország, 1016, Budapest, Budapest, Minta utca, , 3., fszt.')).toEqual({ postalCode: '1016', city: 'Budapest', street: 'Minta utca, 3., fszt.' });
    expect(parseAddress('Budapest 1025 Minta utca 23')).toEqual({ postalCode: '1025', city: 'Budapest', street: 'Minta utca 23' });
    expect(parseAddress('Minta út 17 1106 Budapest')).toEqual({ postalCode: '1106', city: 'Budapest', street: 'Minta út 17' });
    expect(parseAddress('Áruház 144 6725 Szeged Minta út 1/C')).toEqual({ postalCode: '6725', city: 'Szeged', street: 'Minta út 1/C (Áruház 144)' });
    expect(parseAddress('182 Budapest, Minta utca 251.')).toEqual({ postalCode: '1182', city: 'Budapest', street: 'Minta utca 251.' });
    expect(parseAddress('PÉCS,Minta u. 3.')).toEqual({ postalCode: '7600', city: 'Pécs', street: 'Minta u. 3.' });
    expect(parseAddress('Pécsi út 5')).toEqual({ postalCode: '', city: '', street: 'Pécsi út 5' });
    expect(parseAddress(null)).toEqual({ postalCode: '', city: '', street: '' });
  });

  it('határidő: 23:59 = csak határnap', () => {
    expect(parseDeadline('2026-07-06 08:00:00')).toEqual({ date: '2026-07-06', time: '08:00', dateOnly: false });
    expect(parseDeadline('2026-07-06 23:59:00')?.dateOnly).toBe(true);
    expect(parseDeadline('0000-00-00 00:00:00')).toBeNull();
  });

  it('időtartam: alapérték és korlátok', () => {
    expect(todoDuration({ Id: 1, Duration: '0' })).toBe(120);
    expect(todoDuration({ Id: 1, Duration: '180' })).toBe(180);
    expect(todoDuration({ Id: 1, Duration: '5000' })).toBe(600);
  });

  it('párosított telepítő + konkrét időpont → ütemezett kiszállás', () => {
    const job = mapTodo(project, todo, ctx())!;
    expect(job.workOrderId).toBe(workOrderDocId('900001', '7000001'));
    expect(job.technician).toEqual({ id: 'tech-1', name: 'Teszt Technikus' });
    expect(job.schedule).toEqual({ start: zonedMs('2027-01-12', '08:00'), end: zonedMs('2027-01-12', '10:00') });
    expect(job.site).toMatchObject({ postalCode: '7621', city: 'Pécs', street: 'Minta utca 1-3' });
    expect(job.customer.name).toBe('Minta Iskola Kft.');
  });

  it('nincs elérhetőség: megjegyzés, munkalapnév nem kerül át; magánszemély neve igen', () => {
    const job = mapTodo(project, todo, ctx(true, { Type: 'Person', Name: 'Kovács János' }))!;
    const all = JSON.stringify(job);
    expect(all).not.toContain('Minta Péter');
    expect(all).not.toContain('+3630');
    expect(all).not.toContain('@example.test');
    expect(job.customer.name).toBe('Kovács János');
    expect(job.description).toContain('MiniCRM munkalap: #900001 (ML-2026/000001)');
  });

  it('párosítatlan telepítő vagy csak határnap → ütemezésre vár', () => {
    expect(mapTodo(project, todo, ctx(false))!.schedule).toBeNull();
    expect(mapTodo(project, { ...todo, Deadline: '2027-01-12 23:59:00' }, ctx())!.schedule).toBeNull();
  });

  it('lezárt vagy nem terepi teendő → nincs munkalap', () => {
    expect(mapTodo(project, { ...todo, Status: 'Closed' }, ctx())).toBeNull();
    expect(mapTodo(project, { ...todo, Type: '868' }, ctx())).toBeNull();
  });

  it('determinisztikus hash: azonos bemenet azonos, változás eltérő', () => {
    const a = mapTodo(project, todo, ctx())!;
    expect(mapTodo(project, todo, ctx())!.hash).toBe(a.hash);
    expect(mapTodo(project, { ...todo, Deadline: '2027-01-13 08:00:00' }, ctx())!.hash).not.toBe(a.hash);
    // A (nem átvett) megjegyzés változása nem okoz frissítést.
    expect(mapTodo(project, { ...todo, Comment: 'más' }, ctx())!.hash).toBe(a.hash);
  });

  it('döntések: létrehozás, változatlan, frissítés, zárolt; lezárás', () => {
    const job = mapTodo(project, todo, ctx())!;
    expect(planUpsert(null, job)).toBe('create');
    expect(planUpsert({ status: 'scheduled', hash: job.hash }, job)).toBe('unchanged');
    expect(planUpsert({ status: 'scheduled', hash: 'x' }, job)).toBe('update');
    expect(planUpsert({ status: 'in_progress', hash: 'x' }, job)).toBe('locked');
    expect(planClose({ status: 'scheduled' })).toBe('cancel');
    expect(planClose({ status: 'in_progress' })).toBe('locked');
    expect(planClose({ status: 'completed' })).toBe('noop');
  });

  it('ügyfélnév: cég és magánszemély is; név nélkül azonosító', () => {
    expect(customerDisplayName({ Type: 'Business', Name: 'ABC Kft.' }, '1')).toBe('ABC Kft.');
    expect(customerDisplayName({ Type: 'Person', Name: 'Minta  Anna' }, '3')).toBe('Minta Anna');
    expect(customerDisplayName({ Type: 'Person', LastName: 'Minta', FirstName: 'Anna' }, '3')).toBe('Minta Anna');
    expect(customerContactId({ ContactId: '5', MainContactId: '7' } as MiniCrmProject)).toBe('7');
    expect(customerContactId({ ContactId: '5', MainContactId: '0' } as MiniCrmProject)).toBe('5');
    expect(customerDisplayName(null, '2')).toBe('Ismeretlen ügyfél (MiniCRM #2)');
  });

  it('párosítási javaslat e-mail, majd ékezetfüggetlen név alapján', () => {
    const res = suggestPairing(
      [
        { minicrmUserId: '1', name: 'Kovács Kristóf', email: 'KK@example.test' },
        { minicrmUserId: '2', name: 'Tóth Tamás', email: '' },
        { minicrmUserId: '3', name: 'Senki Sándor', email: '' },
      ],
      [
        { id: 'a', displayName: 'Valaki', email: 'kk@example.test' },
        { id: 'b', displayName: 'Toth  Tamas' },
      ],
    );
    expect(res.map((r) => [r.technicianId, r.by])).toEqual([
      ['a', 'email'],
      ['b', 'name'],
      [null, null],
    ]);
  });

  it('az éles API a UserId-ben nevet ad: névvel is párosít', () => {
    const byName = new Map([[pairingNameKey('Kereszti Péter Miklós'), { id: 'tech-9', name: 'Kereszti Péter Miklós' }]]);
    const job = mapTodo(project, { ...todo, UserId: ' kereszti  Péter Miklós ' }, {
      ...ctx(),
      technicianFor: (id) => byName.get(pairingNameKey(id)) ?? null,
    })!;
    expect(job.technician).toEqual({ id: 'tech-9', name: 'Kereszti Péter Miklós' });
  });

  it('nyitott terepi teendő nélkül: kiosztatlan munkarendelés, személyes adat nélkül', () => {
    const job = mapProjectWithoutTodo(project, ctx())!;
    expect(job.workOrderId).toBe(`minicrm_71_${project.Id}_0`);
    expect(job.technician).toBeNull();
    expect(job.schedule).toBeNull();
    expect(job.todoType.name).toBe('Kiosztatlan munkalap');
    expect(JSON.stringify(job)).not.toContain('Kovács János');
  });

  it('típus nélküli nyitott teendő: terepi munka marad, telepítővel', () => {
    const job = mapTodo(project, { ...todo, Type: '' }, ctx())!;
    expect(job.todoType.name).toBe('Teendő (típus nélkül)');
    expect(job.technician?.id).toBe('tech-1');
  });

  it('munkatípus: bitmaszk → név, a címben és a szolgáltatásban megjelenik', () => {
    expect(workTypeLabel(1024)).toBe('Karbantartás Pécs');
    expect(workTypeLabel('80')).toBe('Javítás, Akkucsere');
    expect(workTypeLabel(0)).toBe('');
    const job = mapTodo({ ...project, MunkaTipusa: 256 }, todo, ctx())!;
    expect(job.title.startsWith('Központcsere – ')).toBe(true);
    expect(job.service.name).toBe('Központcsere');
    expect(job.description).toContain('Munkatípus: Központ Csere');
  });

  it('mindenből egy típus: az összevont érték külön típusokra bomlik, szám és szöveg egyformán', () => {
    const names = (v: string | number, todo = '') => workServices(v, todo).map((x) => x.name);
    expect(names('Akkucsere, Garanciális javítás (jótállás)')).toEqual(['Garanciális javítás', 'Akkucsere']);
    expect(names('Garanciális javítás (jótállás), Javítás')).toEqual(['Javítás', 'Garanciális javítás']);
    expect(names(80)).toEqual(['Javítás', 'Akkucsere']);
    expect(names('Karbantartás Pécs')).toEqual(['Karbantartás']);
    expect(names(8 + 1024)).toEqual(['Karbantartás']);
    expect(names('', '1104')).toEqual(['Liftes munka']);
    expect(names('', 'tipus-nelkul')).toEqual(['Nincs megadva']);
    expect(names('Valami új típus')).toEqual(['Nincs megadva']);
    // Minden ismert MiniCRM-érték kap típust.
    for (const [bit] of MINICRM_WORK_TYPES) expect(names(bit)).not.toEqual(['Nincs megadva']);
    expect(new Set(MINICRM_SERVICES.map((x) => x.id)).size).toBe(MINICRM_SERVICES.length);
  });

  it('beállított szabályok: idő összeadva, legnagyobb puffer, minden kompetencia; a MiniCRM-időtartam csak konkrét időpontnál marad', () => {
    const rules: Record<string, ServiceRules> = {
      minicrm_t_javitas: { durationMinutes: 90, travelBufferMinutes: 15, requiredSkillIds: ['riaszto'] },
      minicrm_t_akkucsere: { durationMinutes: 30, travelBufferMinutes: 30, requiredSkillIds: ['riaszto', 'lift'] },
    };
    const c = { ...ctx(), rulesFor: (id: string) => rules[id] };
    const job = mapTodo({ ...project, MunkaTipusa: 80 }, { ...todo, Duration: '0' }, c)!;
    expect(job.service).toMatchObject({ name: 'Javítás, Akkucsere', durationMinutes: 120, travelBufferMinutes: 30, requiredSkillIds: ['lift', 'riaszto'] });
    expect(mapTodo({ ...project, MunkaTipusa: 80 }, { ...todo, Duration: '45', Deadline: '2026-12-22 08:00:00' }, c)!.service.durationMinutes).toBe(45);
    expect(mapTodo({ ...project, MunkaTipusa: 80 }, { ...todo, Duration: '45', Deadline: '2026-12-22 23:59:59' }, c)!.service.durationMinutes).toBe(120);
    // A szabály módosítása a következő szinkronnál frissíti a munkát.
    rules.minicrm_t_javitas.durationMinutes = 60;
    expect(mapTodo({ ...project, MunkaTipusa: 80 }, { ...todo, Duration: '0' }, c)!.hash).not.toBe(job.hash);
  });
});

describe('isDeletedProject', () => {
  it('kész munka: Befejezett és Árazás az irodában (szám vagy név), más állapot nem', async () => {
    const { finishedWork } = await import('../src/minicrm');
    const f = (AMunkaAllapota: string) => !!finishedWork({ Id: '1', AMunkaAllapota } as never);
    for (const v of ['7802', 'Befejezett', '8889', '8894', 'Árazás az irodában Bp.', 'Árazás az irodában Pécs']) expect(f(v), v).toBe(true);
    for (const v of ['', '7801', '8961', '9465', 'Folyamatban lévő', 'Vissza kell menni', 'Meghiúsult']) expect(f(v), v).toBe(false);
  });

  it('csak a Deleted = 1 adatlap törölt', async () => {
    const { isDeletedProject } = await import('../src/minicrm');
    expect(isDeletedProject({ Deleted: '1' })).toBe(true);
    expect(isDeletedProject({ Deleted: 1 })).toBe(true);
    expect(isDeletedProject({ Deleted: '0' })).toBe(false);
    expect(isDeletedProject({})).toBe(false);
    expect(isDeletedProject(null)).toBe(false);
  });
});
