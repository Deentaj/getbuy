export const INVALID_LOGIN_CREDENTIALS_MESSAGE =
  'Invalid email or password. Please check your login credentials and try again.';
export const LOGIN_RATE_LIMITED_MESSAGE =
  'Too many sign-in attempts. Please wait a while and try again.';
export const INVALID_EMAIL_ADDRESS_MESSAGE =
  'Enter an email address in a valid format, such as name@example.com.';
export const INVALID_NIGERIAN_PHONE_MESSAGE =
  'Enter a valid Nigerian mobile number, such as 08031234567.';

const emailLocalPartPattern = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;
const domainLabelPattern = /^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?$/i;

export function isValidEmailAddress(value: string) {
  const email = value.trim();
  if (email.length > 254) return false;

  const separator = email.indexOf('@');
  if (separator <= 0 || separator !== email.lastIndexOf('@') || separator > 64) return false;

  const localPart = email.slice(0, separator);
  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')
    || !emailLocalPartPattern.test(localPart)) return false;

  const labels = email.slice(separator + 1).split('.');
  if (labels.length < 2 || labels.some((label) => label.length > 63 || !domainLabelPattern.test(label))) {
    return false;
  }

  return /^[A-Z]{2,63}$/i.test(labels[labels.length - 1]);
}

export function normalizeNigerianMobileNumber(value: string) {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('234')) {
    digits = digits.slice(3);
  } else if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (!/^[789][01]\d{8}$/.test(digits)) return null;
  return `+234${digits}`;
}

export function isValidNigerianMobileNumber(value: string) {
  return normalizeNigerianMobileNumber(value) !== null;
}

export function getLoginErrorMessage(code: unknown) {
  if (code === 'invalid_credentials') return INVALID_LOGIN_CREDENTIALS_MESSAGE;
  if (code === 'rate_limited') return LOGIN_RATE_LIMITED_MESSAGE;
  if (code === 'invalid_email') return INVALID_EMAIL_ADDRESS_MESSAGE;
  return null;
}
