import { describe, it, expect } from 'vitest';
import { normalize, extractAddress, stripBoilerplate, stripQuoted } from '../src/filters/text';

describe('normalize', () => {
  it('lowercases and strips accents', () => {
    expect(normalize('Acción de TUTELA')).toBe('accion de tutela');
  });
});

describe('extractAddress', () => {
  it('extracts from "Name <addr>"', () => {
    expect(extractAddress('Juan Pérez <Juan@Gmail.com>')).toBe('juan@gmail.com');
  });
  it('accepts bare address', () => {
    expect(extractAddress('a@b.com')).toBe('a@b.com');
  });
});

describe('stripQuoted', () => {
  it('cuts at "> " quoted lines', () => {
    expect(stripQuoted('Hola\nGracias\n> texto citado\n> más')).toBe('Hola\nGracias');
  });
  it('cuts at "El ... escribió:"', () => {
    const body = 'Confirmo\n\nEl lun, 5 oct 2026 a las 10:00, Hotel <r@x.com> escribió:\nviejo';
    expect(stripQuoted(body)).toBe('Confirmo');
  });
  it('cuts at "-----Original Message-----"', () => {
    expect(stripQuoted('Ok\n-----Original Message-----\nviejo')).toBe('Ok');
  });
  it('cuts at "De: x@y.com" header', () => {
    expect(stripQuoted('Ok\nDe: a@b.com\nviejo')).toBe('Ok');
  });
  it('returns body unchanged when no quote', () => {
    expect(stripQuoted('Solo esto')).toBe('Solo esto');
  });
});

describe('stripBoilerplate', () => {
  it('cuts legal notices and keeps what the person wrote', () => {
    const body = 'Todo ok, gracias.\n\nAVISO IMPORTANTE:\nel pasajero realice sus reclamos a los prestadores';
    expect(stripBoilerplate(body)).toBe('Todo ok, gracias.');
  });
  it('cuts confidentiality footers', () => {
    expect(stripBoilerplate('Hola\nEste mensaje es confidencial y para uso del destinatario')).toBe('Hola');
  });
  it('leaves normal bodies untouched', () => {
    expect(stripBoilerplate('Solo esto')).toBe('Solo esto');
  });
});
