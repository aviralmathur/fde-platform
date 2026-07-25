// -----------------------------------------------------------------------------
// Single source of truth for site-wide identity + contact details.
// Every contact touchpoint (header, footer, /about) reads from here.
// Edit these values — nothing else — to change contact info across the site.
// -----------------------------------------------------------------------------

export const site = {
  name: 'Aviral Mathur',
  role: 'Forward Deployed Engineer',
  location: 'Delhi NCR, India',
  // Used for <title> suffixes and meta.
  domain: 'aviralmathur.dev',
} as const;

export const contact = {
  email: 'aviral.mathur@gmail.com',
  linkedin: 'https://www.linkedin.com/in/aviralmathur/',
  github: 'https://github.com/aviralmathur',
  // Framing line shown above the links wherever the contact block appears.
  framing:
    'Working on similar problems? Email me — I reply to everything about deployment and architecture.',
} as const;
