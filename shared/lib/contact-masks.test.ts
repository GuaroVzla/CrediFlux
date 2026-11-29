import { describe, expect, it } from 'vitest'
import {
  DNI_ERROR,
  PHONE_ERROR,
  formatDni,
  formatPhone,
  isValidDni,
  isValidPhone,
} from './contact-masks.js'

describe('máscaras de contacto compartidas', () => {
  it('formatea la cédula con prefijo V- y puntos de miles', () => {
    expect(formatDni('5586513')).toBe('V-5.586.513')
    expect(formatDni('19123456')).toBe('V-19.123.456')
    expect(formatDni('V-12345678')).toBe('V-12.345.678')
    expect(formatDni('')).toBe('V-')
  })

  it('bloquea letras, símbolos y dígitos excedentes en la cédula', () => {
    expect(formatDni('ab V-12.345.678 xyz')).toBe('V-12.345.678')
    expect(formatDni('V-123456789012')).toBe('V-123.456.789')
    expect(isValidDni('V-12.345.678')).toBe(true)
    expect(isValidDni('V-123')).toBe(false)
    expect(DNI_ERROR).toContain('7 y 9 dígitos')
  })

  it('formatea el teléfono con guion después de 4 dígitos', () => {
    expect(formatPhone('04121234567')).toBe('0412-1234567')
    expect(formatPhone('0412-123')).toBe('0412-123')
    expect(formatPhone('0412abc1234567')).toBe('0412-1234567')
  })

  it('convierte el prefijo +58 antiguo al formato local y limita la longitud', () => {
    expect(formatPhone('+58 414-1234567')).toBe('0414-1234567')
    expect(formatPhone('041212345679999')).toBe('0412-1234567')
    expect(isValidPhone('0412-1234567')).toBe(true)
    expect(isValidPhone('0412-123')).toBe(false)
    expect(PHONE_ERROR).toContain('11 dígitos')
  })
})
