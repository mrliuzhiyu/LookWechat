export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: { extend: {
    colors: {
      page: 'var(--page)', surface: 'var(--surface)', brand: 'var(--brand)',
      'brand-soft': 'var(--brand-soft)', 'text-1': 'var(--text-1)',
      'text-2': 'var(--text-2)', 'text-3': 'var(--text-3)', line: 'var(--line)',
    },
    boxShadow: { sm: 'var(--shadow-sm)', md: 'var(--shadow-md)' },
  } },
};
