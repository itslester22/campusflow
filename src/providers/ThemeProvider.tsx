import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

type Theme = 'light' | 'dark'
export type ThemePalette = 'purple' | 'green' | 'mono'

interface ThemeContextShape {
  theme: Theme
  palette: ThemePalette
  toggleTheme: () => void
  setPalette: (palette: ThemePalette) => void
}

const ThemeContext = createContext<ThemeContextShape | undefined>(undefined)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem('campusflow-theme')
    const initialTheme = stored === 'dark' || stored === 'light' ? stored : 'light'
    document.documentElement.dataset.theme = initialTheme
    return initialTheme
  })
  const [palette, setPalette] = useState<ThemePalette>(() => {
    const stored = localStorage.getItem('campusflow-palette')
    const initialPalette = stored === 'green' || stored === 'mono' || stored === 'purple' ? stored : 'green'
    document.documentElement.dataset.palette = initialPalette
    return initialPalette
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('campusflow-theme', theme)
  }, [theme])

  useEffect(() => {
    document.documentElement.dataset.palette = palette
    localStorage.setItem('campusflow-palette', palette)
  }, [palette])

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'light' ? 'dark' : 'light'))
  }, [])

  const value = useMemo(
    () => ({ theme, palette, toggleTheme, setPalette }),
    [theme, palette, toggleTheme]
  )
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextShape {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider')
  return ctx
}
