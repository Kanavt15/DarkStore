import type { ButtonHTMLAttributes } from 'react';

const looks = {
  primary: 'bg-petrol text-panel hover:bg-petrol-deep',
  quiet: 'border border-line bg-panel text-ink hover:border-steel',
};

export function Button({
  look = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof looks }) {
  return (
    <button
      type="button"
      className={`min-h-11 cursor-pointer rounded px-4 pt-1 font-semibold transition-colors disabled:cursor-default disabled:opacity-60 ${looks[look]} ${className}`}
      {...props}
    />
  );
}
