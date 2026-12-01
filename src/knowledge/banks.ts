import { HOTELS, type HotelId } from './hotels';

export type BankName = 'Bancolombia' | 'Davivienda';

export interface BankAccount {
  bank: BankName;
  holder: string;
  type: 'Cuenta Corriente' | 'Cuenta de Ahorros';
  number: string;
  nit?: string;
  cc?: string;
}

export interface BankGroup {
  hotels: HotelId[];
  accounts: BankAccount[];
}

export const SWIFT: Record<BankName, string> = {
  Bancolombia: 'COLOCOBM',
  Davivienda: 'CAFECOBB',
};

export const BANK_GROUPS: Record<string, BankGroup> = {
  AVEXI: {
    hotels: ['AVEXI'],
    accounts: [
      { bank: 'Davivienda', holder: 'CRISTIAN DAVID DUSSAN THERAN', type: 'Cuenta de Ahorros', number: '0550540600046481', nit: '1047462002' },
    ],
  },
  AZUAN_AXIS: {
    hotels: ['AZUAN', 'AXIS'],
    accounts: [
      { bank: 'Davivienda', holder: 'Caribe Hoteles & Suites S.A.S', type: 'Cuenta Corriente', number: '057169989969', nit: '900 801 256-0' },
    ],
  },
  RODADERO: {
    hotels: ['RODADERO'],
    accounts: [
      { bank: 'Bancolombia', holder: 'OPERADORA IRREVERENTE SAS', type: 'Cuenta de Ahorros', number: '9160000513', nit: '901690634' },
    ],
  },
  WINDSOR: {
    hotels: ['WINDSOR'],
    accounts: [
      { bank: 'Bancolombia', holder: 'SOCIEDAD HOTELERA FAM SAS', type: 'Cuenta Corriente', number: '085-000088-34', nit: '901718424' },
      { bank: 'Davivienda', holder: 'SOCIEDAD HOTELERA FAM SAS', type: 'Cuenta Corriente', number: '108969947457', nit: '901718424' },
    ],
  },
  MARINA: {
    hotels: ['MARINA'],
    accounts: [
      { bank: 'Davivienda', holder: 'DT HOTELES & INN S.A.S', type: 'Cuenta Corriente', number: '0571-6999 0330', nit: '900.725.984-9' },
      { bank: 'Bancolombia', holder: 'DT HOTELES & INN SAS', type: 'Cuenta Corriente', number: '098-000011-52', nit: '900.725.984-9' },
    ],
  },
  ECONO: {
    hotels: ['AIXO', 'SANSIRAKA'],
    accounts: [
      { bank: 'Davivienda', holder: 'Econo Hotel Group', type: 'Cuenta Corriente', number: '057169988813', nit: '901116843-1' },
      { bank: 'Bancolombia', holder: 'Econo Hotel Group', type: 'Cuenta Corriente', number: '09800001143', nit: '901116843-1' },
    ],
  },
  BOQUILLA: {
    hotels: ['BOQUILLA'],
    accounts: [
      { bank: 'Bancolombia', holder: 'JARSY ESLYN BARBOZA CALVO', type: 'Cuenta de Ahorros', number: '098-000089-57' },
    ],
  },
  PLAYA_SALGUERO: {
    hotels: ['PLAYA_SALGUERO'],
    accounts: [
      { bank: 'Bancolombia', holder: 'EVELYN PAOLA RIOS ARRIETA', type: 'Cuenta de Ahorros', number: '098-000019-82', cc: '45564561' },
      { bank: 'Davivienda', holder: 'EVELYN PAOLA RIOS ARRIETA', type: 'Cuenta Corriente', number: '057160020129', cc: '45564561' },
    ],
  },
};

function groupFor(hotel: HotelId): BankGroup {
  const group = Object.values(BANK_GROUPS).find((g) => g.hotels.includes(hotel));
  if (!group) throw new Error(`Sin grupo bancario para ${hotel}`);
  return group;
}

function renderAccount(a: BankAccount): string {
  const lines = [`Banco ${a.bank}`, `Titular: ${a.holder}`, `${a.type}: ${a.number}`];
  if (a.nit) lines.push(`NIT: ${a.nit}`);
  if (a.cc) lines.push(`CC: ${a.cc}`);
  return lines.join('\n');
}

export function bankInstructions(hotel: HotelId): { text: string; swift: Partial<Record<BankName, string>> } {
  const group = groupFor(hotel);
  const name = HOTELS[hotel].name;
  const accounts = group.accounts.map(renderAccount).join('\n\n');
  const text =
    `Para realizar el pago mediante transferencia bancaria de su reserva en ${name}, ` +
    `puede utilizar cualquiera de las siguientes cuentas:\n\n${accounts}\n\n` +
    `Por favor, envíenos el comprobante de pago a reservas@gehsuites.com indicando su número de reserva ` +
    `y nombre del titular para confirmar el pago.`;
  const swift: Partial<Record<BankName, string>> = {};
  for (const a of group.accounts) swift[a.bank] = SWIFT[a.bank];
  return { text, swift };
}
