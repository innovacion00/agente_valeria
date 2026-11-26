import { describe, it, expect } from 'vitest';
import { HOTEL_IDS, HOTELS } from '../src/knowledge/hotels';
import { bankInstructions, BANK_GROUPS } from '../src/knowledge/banks';
import { parkingInfo, eventsContact } from '../src/knowledge/info';

describe('hotels', () => {
  it('marks only the four multi-plan hotels', () => {
    const multi = HOTEL_IDS.filter((h) => HOTELS[h].multiPlan).sort();
    expect(multi).toEqual(['AIXO', 'AXIS', 'SANSIRAKA', 'WINDSOR']);
  });
});

describe('banks', () => {
  it('every hotel belongs to exactly one bank group', () => {
    for (const id of HOTEL_IDS) {
      const groups = Object.values(BANK_GROUPS).filter((g) => g.hotels.includes(id));
      expect(groups, id).toHaveLength(1);
    }
  });

  it('AVEXI has only its own Davivienda savings account', () => {
    const { text, swift } = bankInstructions('AVEXI');
    expect(text).toContain('Titular: CRISTIAN DAVID DUSSAN THERAN');
    expect(text).toContain('Cuenta de Ahorros: 0550540600046481');
    expect(text).toContain('NIT: 1047462002');
    expect(text).not.toContain('Caribe Hoteles');
    expect(swift).toEqual({ Davivienda: 'CAFECOBB' });
  });

  it('AZUAN, AXIS and RODADERO share the same accounts', () => {
    const a = bankInstructions('AZUAN').text;
    for (const h of ['AXIS', 'RODADERO'] as const) {
      expect(bankInstructions(h).text).toContain('057169989969');
    }
    expect(a).toContain('Caribe Hoteles & Suites S.A.S');
    expect(a).toContain('098-0000-1054');
  });

  it('never mixes accounts across groups', () => {
    const abi = bankInstructions('SANSIRAKA').text;
    expect(abi).toContain('SMART STAY SAS');
    expect(abi).not.toContain('057169989969');
    expect(abi).not.toContain('Caribe Hoteles');
  });

  it('includes the hotel name and the proof-of-payment instruction', () => {
    const t = bankInstructions('WINDSOR').text;
    expect(t).toContain('Windsor House');
    expect(t).toContain('reservas@gehsuites.com');
    expect(t).toContain('SOCIEDAD HOTELERA FAM SAS');
  });

  it('exposes SWIFT codes only for banks in that group', () => {
    expect(bankInstructions('MARINA').swift).toEqual({ Bancolombia: 'COLOCOBM' });
    expect(bankInstructions('AZUAN').swift).toEqual({ Davivienda: 'CAFECOBB', Bancolombia: 'COLOCOBM' });
  });

  it('uses the corrected Boquilla and Playa Salguero details', () => {
    const b = bankInstructions('BOQUILLA').text;
    expect(b).toContain('Cuenta de Ahorros: 098-000089-57');
    expect(b).toContain('JARSY BARBOSA CALVO');
    const p = bankInstructions('PLAYA_SALGUERO').text;
    expect(p).toContain('EVELYN PAOLA RIOS ARRIETA');
    expect(p).toContain('098-000019-82');
  });
});

describe('parking', () => {
  it('Cartagena: no parking, free subject to availability', () => {
    expect(parkingInfo('CARTAGENA')).toContain('Ningún hotel en Cartagena cuenta con parqueadero');
  });
  it('Santa Marta: Sansiraka and Axis Inn', () => {
    const t = parkingInfo('SANTA_MARTA');
    expect(t).toContain('Sansiraka');
    expect(t).toContain('Axis Inn');
  });
  it('Bogotá: only Windsor House', () => {
    const t = parkingInfo('BOGOTA');
    expect(t).toContain('Windsor');
    expect(t).not.toContain('Madisson');
    expect(t).toContain('Windsor');
  });
});

describe('events', () => {
  it('Windsor House routes to eventos1@', () => {
    expect(eventsContact('WINDSOR').email).toBe('eventos1@gehsuites.com');
  });
  it('other hotels route to eventos@', () => {
    expect(eventsContact('AZUAN').email).toBe('eventos@gehsuites.com');
  });
});

describe('catálogo: hoteles excluidos del agente', () => {
  it('Abi Inn y Madisson Inn ya no están en el catálogo', () => {
    const ids = HOTEL_IDS as readonly string[];
    expect(ids).not.toContain('ABI');
    expect(ids).not.toContain('MADISSON');
    const names = Object.values(HOTELS).map((h) => h.name);
    expect(names).not.toContain('Abi Inn');
    expect(names).not.toContain('Madisson Inn');
  });
  it('quedan 10 hoteles y Bogotá solo tiene Windsor House', () => {
    expect(HOTEL_IDS).toHaveLength(10);
    expect(Object.values(HOTELS).filter((h) => h.city === 'BOGOTA').map((h) => h.name)).toEqual(['Windsor House']);
  });
});

describe('events por ciudad', () => {
  it('outside Bogotá every hotel shares eventos@, so the city is enough', async () => {
    const { eventsContactForCity } = await import('../src/knowledge/info');
    expect(eventsContactForCity('SANTA_MARTA').email).toBe('eventos@gehsuites.com');
    expect(eventsContactForCity('SANTA_MARTA').text).toContain('Santa Marta');
    expect(eventsContactForCity('CARTAGENA').email).toBe('eventos@gehsuites.com');
  });
});
