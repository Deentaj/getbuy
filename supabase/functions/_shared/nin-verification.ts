type NinIdentityNames = {
  first_name?: unknown;
  middle_name?: unknown;
  last_name?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function firstString(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

export function extractDojahNinIdentity(response: unknown): NinIdentityNames | null {
  const result = asRecord(response);
  const entity = asRecord(result?.entity) || asRecord(asRecord(result?.data)?.entity);
  if (!entity) return null;

  const firstName = firstString(entity, ['first_name', 'firstName']);
  const lastName = firstString(entity, ['last_name', 'lastName']);
  if (!firstName || !lastName) return null;

  return {
    first_name: firstName,
    middle_name: firstString(entity, ['middle_name', 'middleName', 'other_names']),
    last_name: lastName,
  };
}

function nameTokens(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function removeNameTokens(tokens: string[], namesToRemove: string[]) {
  const remaining = [...tokens];
  for (const name of namesToRemove) {
    const index = remaining.indexOf(name);
    if (index < 0) return null;
    remaining.splice(index, 1);
  }
  return remaining;
}

export function isValidNin(value: unknown): value is string {
  return typeof value === 'string' && /^\d{11}$/.test(value);
}

export function matchesNinProfileName(profileName: string, entity: NinIdentityNames) {
  if (
    typeof entity.first_name !== 'string'
    || typeof entity.last_name !== 'string'
    || !entity.first_name.trim()
    || !entity.last_name.trim()
  ) {
    return false;
  }

  const accountTokens = nameTokens(profileName);
  const firstAndLastNames = [
    ...nameTokens(entity.first_name),
    ...nameTokens(entity.last_name),
  ];
  if (
    accountTokens.length < 2
    || firstAndLastNames.length < 2
  ) {
    return false;
  }

  const accountMiddleNames = removeNameTokens(accountTokens, firstAndLastNames);
  if (!accountMiddleNames) return false;
  const identityMiddleNames = nameTokens(typeof entity.middle_name === 'string' ? entity.middle_name : '');
  const comparedMiddleNames = Math.min(accountMiddleNames.length, identityMiddleNames.length);
  return accountMiddleNames.slice(0, comparedMiddleNames).every((middleName, index) => {
    const identityMiddleName = identityMiddleNames[index];
    return middleName === identityMiddleName
      || (middleName.length === 1 && identityMiddleName.startsWith(middleName))
      || (identityMiddleName.length === 1 && middleName.startsWith(identityMiddleName));
  });
}
