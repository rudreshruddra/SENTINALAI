export type CountryDial = {
  code: string
  name: string
  dial: string
  minDigits: number
  maxDigits: number
}

export const COUNTRIES: CountryDial[] = [
  { code: 'IN', name: 'India (+91)', dial: '+91', minDigits: 10, maxDigits: 10 },
  { code: 'US', name: 'United States (+1)', dial: '+1', minDigits: 10, maxDigits: 10 },
  { code: 'CA', name: 'Canada (+1)', dial: '+1', minDigits: 10, maxDigits: 10 },
  { code: 'GB', name: 'United Kingdom (+44)', dial: '+44', minDigits: 10, maxDigits: 11 },
  { code: 'AE', name: 'UAE (+971)', dial: '+971', minDigits: 9, maxDigits: 9 },
  { code: 'AU', name: 'Australia (+61)', dial: '+61', minDigits: 9, maxDigits: 9 },
  { code: 'SG', name: 'Singapore (+65)', dial: '+65', minDigits: 8, maxDigits: 8 },
  { code: 'SA', name: 'Saudi Arabia (+966)', dial: '+966', minDigits: 9, maxDigits: 9 },
  { code: 'DE', name: 'Germany (+49)', dial: '+49', minDigits: 10, maxDigits: 12 },
  { code: 'FR', name: 'France (+33)', dial: '+33', minDigits: 9, maxDigits: 9 },
  { code: 'JP', name: 'Japan (+81)', dial: '+81', minDigits: 10, maxDigits: 11 },
  { code: 'MY', name: 'Malaysia (+60)', dial: '+60', minDigits: 9, maxDigits: 10 },
]

export function formatPhoneWithCountry(dial: string, rawLocal: string): { valid: boolean; e164: string; message?: string } {
  const trimmed = rawLocal.trim()
  if (trimmed.startsWith('+')) {
    const digits = trimmed.slice(1).replace(/\D/g, '')
    if (digits.length < 8 || digits.length > 15) {
      return { valid: false, e164: `+${digits}`, message: 'Enter a valid international phone number.' }
    }
    return { valid: true, e164: `+${digits}` }
  }
  const digits = trimmed.replace(/\D/g, '').replace(/^0+/, '')
  const country = COUNTRIES.find((c) => c.dial === dial) ?? COUNTRIES[0]
  if (digits.length < country.minDigits || digits.length > country.maxDigits) {
    return {
      valid: false,
      e164: `${dial}${digits}`,
      message: `${country.name} requires ${country.minDigits === country.maxDigits ? country.minDigits : `${country.minDigits}-${country.maxDigits}`} digits.`,
    }
  }
  return { valid: true, e164: `${dial}${digits}` }
}
