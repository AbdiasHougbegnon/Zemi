/** Numéro international (« +33612345678 »), ou null s'il est invalide. */
export function normalizePhone(input: string, prefix: string): string | null {
  let phone = input.replace(/[\s.\-()/]/g, '').replace(/^00/, '+');
  if (!phone.startsWith('+')) phone = prefix + phone;
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return null;

  // France : le premier 0 disparaît, puis 9 chiffres.
  if (phone.startsWith('+33')) {
    phone = phone.replace(/^\+330/, '+33');
    return /^\+33[1-9]\d{8}$/.test(phone) ? phone : null;
  }
  // Bénin : 10 chiffres depuis le 30 novembre 2024, « 01 » suivi des 8 anciens chiffres.
  if (phone.startsWith('+229')) {
    phone = phone.replace(/^\+229(\d{8})$/, '+22901$1');
    return /^\+22901\d{8}$/.test(phone) ? phone : null;
  }
  return phone;
}

/** « +229 01 55 55 55 55 », « +33 6 12 34 56 78 » */
export function displayPhone(phone: string): string {
  const [, prefix, rest] = /^(\+33|\+229|\+221)(\d+)$/.exec(phone) ?? [];
  if (!prefix || !rest) return phone;
  const odd = rest.length % 2 ? rest.slice(0, 1) + ' ' : '';
  return `${prefix} ${odd}${rest.slice(odd ? 1 : 0).replace(/(\d{2})(?=\d)/g, '$1 ')}`.replaceAll(' ', '\u00a0');
}
