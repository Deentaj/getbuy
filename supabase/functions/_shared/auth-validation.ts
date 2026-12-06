export const INVALID_LOGIN_CREDENTIALS_MESSAGE =
  'Invalid email or password. Please check your login credentials and try again.';
export const LOGIN_RATE_LIMITED_MESSAGE =
  'Too many sign-in attempts. Please wait a while and try again.';
export const INVALID_EMAIL_ADDRESS_MESSAGE =
  'Enter an email address in a valid format, such as name@example.com.';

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

export function getLoginErrorMessage(code: unknown) {
  if (code === 'invalid_credentials') return INVALID_LOGIN_CREDENTIALS_MESSAGE;
  if (code === 'rate_limited') return LOGIN_RATE_LIMITED_MESSAGE;
  if (code === 'invalid_email') return INVALID_EMAIL_ADDRESS_MESSAGE;
  return null;
}
