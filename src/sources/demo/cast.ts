/**
 * Who appears in the demo day. Every name here is invented: projects, folders,
 * files, sites, MCP servers and session titles. The seed and this file decide
 * the whole day, so change them here and nowhere else.
 */

export const SEED = 41;

export const MODEL = {
  heavy: 'claude-fable-5-2',
  wide: 'claude-opus-5-6',
  narrow: 'claude-sonnet-5-6',
  light: 'claude-haiku-5-5',
} as const;

export type ModelSize = keyof typeof MODEL;

export interface DemoSwarm {
  title: string;
  /** One subagent each: a title, and the folder it works in. */
  jobs: ReadonlyArray<readonly [title: string, area: string]>;
}

export interface DemoProject {
  name: string;
  cwd: string;
  /** Top-level folders and some files in each. The first ones get the most work. */
  areas: Readonly<Record<string, readonly string[]>>;
  /** A command that checks the work, and how many seconds it takes. */
  check: { command: string; seconds: readonly [number, number] };
  /** A command somebody would want to be asked about. */
  risky: string;
  hosts: readonly string[];
  servers: ReadonlyArray<readonly [server: string, tool: string]>;
  titles: readonly string[];
  swarm: DemoSwarm;
}

const project = (name: string, rest: Omit<DemoProject, 'name' | 'cwd'>): DemoProject => ({
  name,
  cwd: `C:\\work\\${name}`,
  ...rest,
});

export const PROJECTS = {
  /** A web shop. The busiest project. */
  shop: project('tamarisk-shop', {
    areas: {
      src: ['pages/cart.tsx', 'pages/checkout.tsx', 'pages/product.tsx', 'lib/prices.ts', 'lib/session.ts', 'components/basket.tsx'],
      tests: ['checkout.test.ts', 'cart.test.ts', 'prices.test.ts', 'search.test.ts'],
      styles: ['tokens.css', 'forms.css', 'layout.css'],
      public: ['sizes.json', 'manifest.json'],
      docs: ['checkout.md', 'releases.md'],
    },
    check: { command: 'npm test', seconds: [14, 45] },
    risky: 'npm run seed:reset',
    hosts: ['docs.example.com', 'forms.example.org', 'forum.example.net'],
    servers: [['lookout', 'list_errors'], ['corkboard', 'read_card']],
    titles: [
      'Show delivery dates in the cart', 'Speed up the product page', 'Remember the chosen size', 'Tidy the address form',
      'Fix totals with two vouchers', 'Add a gift note', 'Move prices to one module', 'Stop the basket flickering',
      'Sort search results by stock', 'Fix the empty cart page', 'Shrink the product images', 'Test the returns form',
    ],
    swarm: {
      title: 'Check the forms on every page',
      jobs: [
        ['Check the address form', 'src'], ['Check the voucher field', 'src'], ['Check the search box', 'src'], ['Find untested forms', 'tests'],
        ['Compare field styles', 'styles'], ['Read the form guide', 'docs'], ['Check the sign-up form', 'src'], ['Check error messages', 'tests'],
      ],
    },
  }),
  /** The service behind it. */
  api: project('quillfin-api', {
    areas: {
      src: ['orders/routes.ts', 'orders/service.ts', 'stock/service.ts', 'auth/tokens.ts', 'http/errors.ts', 'http/paging.ts'],
      migrations: ['0041_order_notes.sql', '0042_stock_index.sql', '0043_split_address.sql'],
      tests: ['orders.test.ts', 'stock.test.ts', 'paging.test.ts'],
      schemas: ['order.json', 'stock.json', 'customer.json'],
      docs: ['endpoints.md', 'errors.md'],
    },
    check: { command: 'npm run test:api', seconds: [18, 60] },
    risky: 'npm run migrate',
    hosts: ['reference.example.com', 'packages.example.org'],
    servers: [['almanac', 'run_query'], ['corkboard', 'read_card']],
    titles: [
      'Page the orders list', 'Return clearer errors', 'Index stock by shelf', 'Drop the old address column',
      'Cache the stock lookup', 'Log slow requests', 'Check tokens in one place', 'Write tests for refunds',
      'Rename the customer fields', 'Fix time zones in reports', 'Validate order notes',
    ],
    swarm: {
      title: 'Describe every endpoint',
      jobs: [
        ['Describe the order routes', 'src'], ['Describe the stock routes', 'src'], ['Match schemas to routes', 'schemas'],
        ['Check the error list', 'docs'], ['Find untested routes', 'tests'], ['Read the token rules', 'src'],
      ],
    },
  }),
  /** Nightly data jobs. */
  pipeline: project('sedge-pipeline', {
    areas: {
      jobs: ['load_readings.py', 'clean_readings.py', 'daily_totals.py', 'export.py'],
      sql: ['readings.sql', 'totals.sql', 'stations.sql'],
      tests: ['test_clean.py', 'test_totals.py', 'test_export.py'],
      notebooks: ['gaps.ipynb', 'march.ipynb'],
      config: ['stations.yaml', 'schedule.yaml'],
    },
    check: { command: 'python -m pytest', seconds: [22, 75] },
    risky: 'python -m jobs.backfill',
    hosts: ['data.example.org', 'reference.example.com'],
    servers: [['almanac', 'run_query'], ['almanac', 'list_tables']],
    titles: [
      'Fill gaps in station data', 'Split the totals job', 'Drop duplicate readings', 'Retry failed exports',
      'Chart the missing days', 'Move stations to config', 'Check units on import', 'Speed up the clean step',
      'Explain the March dip', 'Test the export job',
    ],
    swarm: {
      title: 'Audit the station feeds',
      jobs: [
        ['Look for missing days', 'sql'], ['Check units by station', 'config'], ['Compare totals', 'sql'],
        ['Trace late files', 'jobs'], ['Review the clean step', 'jobs'], ['Read the March notes', 'notebooks'],
      ],
    },
  }),
  /** Servers and deploys. Careful work. */
  infra: project('brindle-infra', {
    areas: {
      modules: ['network/main.tf', 'database/main.tf', 'storage/main.tf', 'alerts/main.tf'],
      environments: ['staging/main.tf', 'live/main.tf'],
      scripts: ['rotate.sh', 'drain.sh', 'snapshot.sh'],
      docs: ['runbook.md', 'restore.md'],
      policies: ['access.json', 'backup.json'],
    },
    check: { command: 'make plan', seconds: [25, 70] },
    risky: 'make apply ENV=staging',
    hosts: ['registry.example.net', 'reference.example.com'],
    servers: [['lookout', 'list_alerts'], ['lookout', 'read_metric']],
    titles: [
      'Shorten the log retention', 'Add an alert for full disks', 'Move backups to cold storage', 'Tag every resource',
      'Close unused ports', 'Write the restore guide', 'Resize the staging database', 'Rename the network module',
      'Snapshot before each deploy',
    ],
    swarm: {
      title: 'Compare staging with live',
      jobs: [
        ['Compare the network rules', 'modules'], ['Compare database sizes', 'environments'], ['Compare backup policies', 'policies'],
        ['Compare alert limits', 'modules'], ['Check the runbook', 'docs'],
      ],
    },
  }),
  /** The public handbook. Reads the web a lot. */
  docs: project('oxbow-docs', {
    areas: {
      content: ['start.md', 'install.md', 'guides/import.md', 'guides/export.md', 'faq.md', 'reference/settings.md'],
      theme: ['layout.css', 'nav.html', 'search.js'],
      scripts: ['check-links.mjs', 'build-index.mjs'],
      images: ['import-steps.svg', 'overview.svg'],
    },
    check: { command: 'npm run build', seconds: [9, 28] },
    risky: 'npm run publish:preview',
    hosts: ['style.example.com', 'docs.example.com', 'forum.example.net', 'packages.example.org'],
    servers: [['corkboard', 'list_cards'], ['corkboard', 'read_card']],
    titles: [
      'Rewrite the import guide', 'Fix broken links', 'Add a page on settings', 'Shorten the start page',
      'Redraw the overview diagram', 'Answer the top questions', 'Make search find headings', 'Check the export steps',
      'Add dates to release notes',
    ],
    swarm: {
      title: 'Proofread the guides',
      jobs: [
        ['Proofread the import guide', 'content'], ['Proofread the export guide', 'content'], ['Proofread the FAQ', 'content'],
        ['Check every outside link', 'scripts'], ['Compare terms across pages', 'content'], ['Check the image labels', 'images'],
      ],
    },
  }),
  /** Shared interface parts. */
  kit: project('wickerkit', {
    areas: {
      packages: ['menu/menu.tsx', 'dialog/dialog.tsx', 'dates/picker.tsx', 'table/table.tsx', 'tabs/tabs.tsx'],
      stories: ['menu.stories.tsx', 'dates.stories.tsx', 'table.stories.tsx'],
      tests: ['menu.test.tsx', 'dates.test.tsx', 'focus.test.tsx'],
      tools: ['build.mjs', 'sizes.mjs'],
    },
    check: { command: 'npm run test:kit', seconds: [12, 40] },
    risky: 'npm run release:dry',
    hosts: ['patterns.example.org', 'docs.example.com', 'forum.example.net'],
    servers: [['lookout', 'take_snapshot'], ['corkboard', 'read_card']],
    titles: [
      'Make tables scroll sideways', 'Trap focus in dialogs', 'Cut the bundle size', 'Add a week view',
      'Name every icon button', 'Fix tabs in narrow windows', 'Write stories for menus', 'Test right-to-left text',
    ],
    swarm: {
      title: 'Test every part by keyboard',
      jobs: [
        ['Test the menu', 'packages'], ['Test the dialog', 'packages'], ['Test the date picker', 'packages'],
        ['Test the table', 'packages'], ['Test the tabs', 'packages'], ['Read the focus tests', 'tests'], ['Look for missing stories', 'stories'],
      ],
    },
  }),
} as const satisfies Record<string, DemoProject>;

export type ProjectId = keyof typeof PROJECTS;
export const PROJECT_LIST: readonly DemoProject[] = Object.values(PROJECTS);

/** The flights already up when the demo starts. `opening.ts` says what they do. */
export const OPENING = {
  held: { project: 'shop', title: 'Fix flaky checkout test', model: 'wide' },
  lead: { project: 'shop', title: 'Check every page for accessibility', model: 'heavy' },
  question: { project: 'api', title: 'Split the orders endpoint', model: 'wide' },
  queries: { project: 'api', title: 'Trace the slow queries', model: 'wide' },
  lookup: { project: 'api', title: 'List unused settings', model: 'light' },
  diverted: { project: 'pipeline', title: 'Backfill the March readings', model: 'narrow' },
  tanker: { project: 'pipeline', title: 'Rework the nightly import', model: 'heavy' },
  lands: { project: 'infra', title: 'Rotate the staging certificates', model: 'narrow' },
  lost: { project: 'infra', title: 'Find unused DNS records', model: 'light' },
  gate: { project: 'docs', title: 'Plan the new handbook', model: 'wide' },
  reader: { project: 'docs', title: 'Update the install guide', model: 'narrow' },
  picker: { project: 'kit', title: 'Build the date picker', model: 'wide' },
  menus: { project: 'kit', title: 'Fix keyboard focus in menus', model: 'narrow' },
} as const satisfies Record<string, { project: ProjectId; title: string; model: ModelSize }>;

export const QUERY_JOBS = [
  ['Time the order queries', 'src'],
  ['Read the index history', 'migrations'],
] as const;

/** The big swarm: a title, the folder it works in, and the size of the model. */
export const BIG_SWARM: ReadonlyArray<readonly [title: string, area: string, model: ModelSize]> = [
  ['Check the cart page', 'src', 'wide'],
  ['Check the checkout page', 'src', 'wide'],
  ['Check colour contrast', 'styles', 'narrow'],
  ['Read the contrast rules', 'web', 'narrow'],
  ['Find images with no text', 'public', 'light'],
  ['Check the product page', 'src', 'narrow'],
  ['Run the keyboard tests', 'tests', 'narrow'],
  ['Check form labels', 'src', 'wide'],
  ['Check the search page', 'src', 'narrow'],
  ['Read the form guidance', 'web', 'wide'],
  ['Check focus outlines', 'styles', 'narrow'],
  ['List pages with no title', 'src', 'light'],
  ['Check the size guide', 'public', 'light'],
  ['Test the voucher field', 'tests', 'wide'],
  ['Check heading order', 'src', 'narrow'],
  ['Read the screen reader notes', 'web', 'narrow'],
  ['Check the footer links', 'src', 'light'],
  ['Check the release notes', 'docs', 'light'],
  ['Check motion settings', 'styles', 'narrow'],
  ['Test the basket', 'tests', 'narrow'],
  ['Check the returns page', 'src', 'wide'],
  ['Compare similar shops', 'web', 'narrow'],
  ['Check error messages', 'src', 'narrow'],
  ['Check text sizes', 'styles', 'light'],
  ['Check the account page', 'src', 'wide'],
  ['Write up what is missing', 'docs', 'narrow'],
];
