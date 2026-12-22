import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as dates from '@/domain/dates';
import { AppError, knownErrors, messageFor } from '@/domain/errors';
import { euros, francs, percent, quote } from '@/domain/money';
import { cancellationText, initials, plural, progress, reputation, steps } from '@/domain/parcel';
import { displayPhone, normalizePhone } from '@/domain/phone';

const fees = { fee_bps: 500, fee_min_cents: 200 };
const plain = (text: string) => text.replaceAll('\u00a0', ' ');

describe('prix', () => {
  it('ajoute 5 % de frais, avec 2 € minimum', () => {
    expect(quote(5, 800, fees)).toEqual({ base: 4000, fee: 200, total: 4200 });
    expect(quote(10, 800, fees)).toEqual({ base: 8000, fee: 400, total: 8400 });
    expect(quote(1, 700, fees)).toEqual({ base: 700, fee: 200, total: 900 });
    expect(quote(7, 750, fees)).toEqual({ base: 5250, fee: 263, total: 5513 });
  });

  it('s’affiche à la française', () => {
    expect(plain(euros(4200))).toBe('42 €');
    expect(plain(euros(4950))).toBe('49,50 €');
    expect(plain(euros(905))).toBe('9,05 €');
    expect(plain(euros(123456))).toBe('1 234,56 €');
    expect(plain(euros(0))).toBe('0 €');
    expect(plain(francs(4200))).toBe('27 550 FCFA');
    expect(plain(percent(500))).toBe('5 %');
    expect(plain(percent(250))).toBe('2,5 %');
  });
});

describe('dates', () => {
  it('s’écrivent en français', () => {
    expect(dates.shortDate('2026-12-26')).toBe('sam. 26 déc.');
    expect(dates.longDate('2027-01-01')).toBe('vendredi 1er janvier');
    expect(dates.addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(dates.addDays('2027-03-27', 2)).toBe('2027-03-29'); // passage à l'heure d'été
    expect(dates.monthsBetween('2026-12-22', '2027-02-20')).toEqual(['2026-12', '2027-01', '2027-02']);
    expect(dates.monthsBetween('2027-01-31', '2027-03-01')).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(dates.monthName('2027-02')).toBe('février');
    expect(dates.countdown(845_000)).toBe('14 min 05 s');
    expect(dates.countdown(-5)).toBe('0 min 00 s');
  });

  it('forme des semaines complètes du lundi au dimanche', () => {
    const weeks = dates.weeksOf('2027-01'); // le 1er janvier 2027 est un vendredi
    expect(weeks[0]).toEqual([null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(weeks).toHaveLength(5);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
  });
});

describe('téléphone', () => {
  it('accepte les écritures courantes', () => {
    expect(normalizePhone('06 12 34 56 78', '+33')).toBe('+33612345678');
    expect(normalizePhone('+33 (0)6 12 34 56 78', '+33')).toBe('+33612345678');
    expect(normalizePhone('0033612345678', '+229')).toBe('+33612345678');
    expect(normalizePhone('01 55 55 55 55', '+229')).toBe('+2290155555555');
    expect(normalizePhone('+229 55 55 55 55', '+229')).toBe('+2290155555555'); // ancien numéro à 8 chiffres
    expect(normalizePhone('77 123 45 67', '+221')).toBe('+221771234567');
  });

  it('refuse les numéros impossibles', () => {
    for (const wrong of ['', '123', '06 12 34 56', 'bonjour', '+33 0000']) expect(normalizePhone(wrong, '+33')).toBeNull();
    expect(normalizePhone('+229 02 55 55 55 55', '+229')).toBeNull();
  });

  it('s’affiche par paires', () => {
    expect(plain(displayPhone('+2290155555555'))).toBe('+229 01 55 55 55 55');
    expect(plain(displayPhone('+33612345678'))).toBe('+33 6 12 34 56 78');
    expect(displayPhone('+14155550100')).toBe('+14155550100');
  });
});

describe('colis', () => {
  const route = { origin: 'Paris', destination: 'Cotonou' };

  it('montre où il en est, même pendant un litige', () => {
    const done = (b: Parameters<typeof steps>[0]) => steps(b, route).filter((s) => s.done).length;
    expect(done({ status: 'paid', disputed_from: null })).toBe(1);
    expect(done({ status: 'delivered', disputed_from: null })).toBe(5);
    expect(done({ status: 'disputed', disputed_from: 'in_transit' })).toBe(3);
    expect(done({ status: 'pending_payment', disputed_from: null })).toBe(0);
    expect(progress({ status: 'arrived', disputed_from: null })).toBe(0.8);
  });

  it('explique une annulation et le remboursement', () => {
    expect(plain(cancellationText({ cancel_reason: 'sender', refund_cents: 4000 }))).toContain('40 € vous sont remboursés');
    expect(cancellationText({ cancel_reason: 'sender', refund_cents: null })).toContain('Rien n’a été débité');
    expect(initials('Aïcha D.')).toBe('AD');
  });
});

describe('erreurs', () => {
  it('chaque refus de la base a son explication en français', () => {
    const sql = readFileSync(join(import.meta.dirname, '../../supabase/migrations/20261222100100_functions.sql'), 'utf8');
    const codes = new Set([...sql.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]!));
    const internal = ['amount_mismatch', 'token_invalid']; // jamais montrés à une personne
    expect([...codes].filter((code) => !knownErrors.includes(code) && !internal.includes(code))).toEqual([]);
  });

  it('une panne inattendue reste compréhensible', () => {
    expect(messageFor(new Error('duplicate key'))).toBe('Un problème est survenu. Réessayez dans un instant.');
    expect(messageFor(new AppError('own_trip'))).toBe('C’est votre propre voyage.');
  });
});

describe('textes et périodes', () => {
  it('limite la recherche au mois choisi, sans passé ni date trop lointaine', () => {
    expect(dates.period('', 60, '2026-12-22')).toEqual({ from: '2026-12-22', to: '2027-02-20' });
    expect(dates.period('2026-12', 60, '2026-12-22')).toEqual({ from: '2026-12-22', to: '2026-12-31' });
    expect(dates.period('2027-01', 60, '2026-12-22')).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(dates.period('2027-02', 60, '2026-12-22')).toEqual({ from: '2027-02-01', to: '2027-02-20' });
  });
  it('accorde chaque mot', () => {
    expect(plural(1, 'voyageur')).toBe('1 voyageur');
    expect(plural(3, 'voyageur')).toBe('3 voyageurs');
    expect(plural(2, 'colis livré')).toBe('2 colis livrés');
  });
  it('résume la réputation', () => {
    expect(reputation({ rating: null, identity_status: 'none' } as never)).toBe('Pas encore noté');
    expect(reputation({ rating: 4.8, identity_status: 'verified' } as never)).toBe('4,8 sur 5, identité vérifiée');
  });
});
