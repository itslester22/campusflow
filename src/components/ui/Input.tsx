import type {
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  hint?: string
}

export function Input({ label, error, hint, id, className = '', ...rest }: InputProps) {
  const inputId = id ?? rest.name
  return (
    <div className="field">
      {label && (
        <label className="label" htmlFor={inputId}>
          {label}
          {rest.required && <span className="required"> *</span>}
        </label>
      )}
      <input
        id={inputId}
        className={`input ${error ? 'input-error' : ''} ${className}`}
        aria-invalid={!!error}
        {...rest}
      />
      {error && <div className="field-error">{error}</div>}
      {!error && hint && <div className="field-hint">{hint}</div>}
    </div>
  )
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  error?: string
  hint?: string
}

export function Select({
  label,
  error,
  hint,
  id,
  className = '',
  children,
  ...rest
}: SelectProps) {
  const selectId = id ?? rest.name
  return (
    <div className="field">
      {label && (
        <label className="label" htmlFor={selectId}>
          {label}
          {rest.required && <span className="required"> *</span>}
        </label>
      )}
      <select
        id={selectId}
        className={`select ${error ? 'input-error' : ''} ${className}`}
        aria-invalid={!!error}
        {...rest}
      >
        {children}
      </select>
      {error && <div className="field-error">{error}</div>}
      {!error && hint && <div className="field-hint">{hint}</div>}
    </div>
  )
}

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  error?: string
  hint?: string
}

export function Textarea({ label, error, hint, id, className = '', ...rest }: TextareaProps) {
  const taId = id ?? rest.name
  return (
    <div className="field">
      {label && (
        <label className="label" htmlFor={taId}>
          {label}
          {rest.required && <span className="required"> *</span>}
        </label>
      )}
      <textarea
        id={taId}
        className={`textarea ${error ? 'input-error' : ''} ${className}`}
        aria-invalid={!!error}
        {...rest}
      />
      {error && <div className="field-error">{error}</div>}
      {!error && hint && <div className="field-hint">{hint}</div>}
    </div>
  )
}
