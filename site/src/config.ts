// -----------------------------------------------------------------------------
// Single source of truth for site-wide identity + contact details.
// The PLATFORM (the field guide) is the public-facing brand — masthead, titles,
// footer. The PERSON (Aviral) is confined to the About page and the contact
// block. Keeping these separate is deliberate: the site is about forward
// deployed engineering as a craft, not about one engineer.
// Edit these values — nothing else — to change identity/contact across the site.
// -----------------------------------------------------------------------------

export const site = {
  // Platform identity (brand)
  platform: 'FDE Field Guide',
  tagline: 'Forward deployed engineering as a craft and a career',
  // Used for <title> suffixes and meta.
  domain: 'fdefieldguide.com',
  // Person (used only on /about + contact + the "who's behind it" line)
  name: 'Aviral Mathur',
  role: 'Forward Deployed Engineer',
  location: 'Delhi NCR, India',
} as const;

export const contact = {
  email: 'aviral.mathur@gmail.com',
  linkedin: 'https://www.linkedin.com/in/aviralmathur/',
  github: 'https://github.com/aviralmathur',
  // Framing line shown above the links wherever the contact block appears.
  framing:
    'Working on similar problems? Email me — I reply to everything about deployment and architecture.',
} as const;

// -----------------------------------------------------------------------------
// Newsletter (Buttondown). Privacy-clean: a plain <form> that POSTs to Buttondown
// only on submit — no tracking script, no cookies, nothing third-party on load.
// Set `username` to your Buttondown handle; everything else is copy.
// NOTE: the CSP in vercel.json must allow `form-action https://buttondown.com`.
// -----------------------------------------------------------------------------
// TODO(aviral): set your Buttondown username. Until then the form renders
// disabled with a "signups open soon" note, so nothing ships broken.
const buttondownUsername: string = 'REPLACE_ME';

export const newsletter = {
  username: buttondownUsername,
  heading: 'Field notes by email',
  blurb:
    'New builds and playbooks on forward deployed engineering — occasionally, when there is something worth sending. No spam; unsubscribe in one click.',
  cta: 'Subscribe',
  enabled: buttondownUsername !== 'REPLACE_ME' && buttondownUsername.length > 0,
  actionUrl: `https://buttondown.com/api/emails/embed-subscribe/${buttondownUsername}`,
} as const;
