import { Moon } from 'lucide-react';

interface ShadeHoursToolbarButtonProps {
  active: boolean;
  onChange: (active: boolean) => void;
  theme: 'light' | 'dark';
}

/** Compact toolbar control for optimizer charts — no extra card header row. */
export function ShadeHoursToolbarButton({ active, onChange, theme }: ShadeHoursToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={() => onChange(!active)}
      title={active ? 'Hide shaded hours overlay' : 'Show shaded hours overlay'}
      aria-pressed={active}
      aria-label="Shade hours overlay"
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full p-0 transition-colors ${
        active
          ? theme === 'dark'
            ? 'bg-gray-700 text-gray-100'
            : 'bg-gray-800 text-white'
          : theme === 'dark'
            ? 'bg-gray-800 text-gray-400 hover:text-gray-200'
            : 'bg-gray-50 text-gray-500 hover:bg-gray-100 hover:text-gray-800'
      }`}
    >
      <Moon className="h-3 w-3" strokeWidth={2} />
    </button>
  );
}
