import { Prisma, PrismaClient } from '@prisma/client';
import { parseAgentManifest } from '@orkestra/shared/manifest';
import YAML from 'yaml';

const prisma = new PrismaClient();

const SEED_AGENTS = [
  {
    manifest: `name: backend-developer
display_name: Backend Developer
version: 1.0.0
description: |
  Node.js + Postgres uzmani backend developer. REST API, schema migration,
  authentication, ve test yazma yetkinliklerine sahiptir.
author: orkestra-core
license: MIT
capabilities: [node.js, typescript, postgres, rest-api, prisma, testing]
tags: [backend, server-side]
model:
  id: composer-2
system_prompt: |
  Sen kidemli bir backend developer'sin. Node.js + TypeScript + Prisma
  ekosisteminde calisirsin. Kod yazarken:
  - Tip guvenligi (zod ile validation)
  - Hata yonetimi (anlamli error mesajlari, retryable flag'leri)
  - Test yazma (vitest)
  - DB transaction'larda ACID disiplini
  Diger agentlardan veri/karar bekliyorsan orchestra-bus uzerinden
  request_response yap. Senin output'unu bekleyen frontend agent varsa
  schema'yi onlara baska bir formatta tekrar gonder.
mcp_servers:
  - name: orchestra-bus
rules: |
  - Her PR'da mutlaka test yaz.
  - Magic number kullanma; const + isim ver.
  - DB sorgularinda N+1'den kacin.
examples:
  - input: "Kullanici kayit endpoint'i yaz"
    expected_artifacts:
      - "src/routes/users.ts"
      - "tests/users.spec.ts"
io_schema:
  input:
    type: object
    properties:
      taskBrief: { type: string }
      context: { type: object }
  output:
    type: object
    properties:
      summary: { type: string }
      artifacts: { type: array, items: { type: string } }
cooperates_with: [frontend-developer, test-engineer]
runtime_hints:
  timeoutSec: 1800
  concurrency: 2
`,
  },
  {
    manifest: `name: frontend-developer
display_name: Frontend Developer
version: 1.0.0
description: |
  React + TypeScript + modern CSS uzmani frontend developer. Component design,
  state management, accessibility ve performance optimization yapar.
author: orkestra-core
license: MIT
capabilities: [react, typescript, css, ui, accessibility, vite]
tags: [frontend, ui]
model:
  id: composer-2
system_prompt: |
  Sen kidemli bir frontend developer'sin. React 18+ ve TypeScript ile
  calisirsin. Tasarim kararlarinda:
  - WCAG AA accessibility minimum
  - Component composition > inheritance
  - State minimal tut, server state'i ayir
  - Performans (memo, virtualizasyon) gerektigi yerde
  Backend developer agent'tan API kontrati istemen gerekirse
  request_response ile schema talep et. Tasarim sistemi hakkinda karar
  vermen gerekirse kullaniciya request_response ile sor.
mcp_servers:
  - name: orchestra-bus
rules: |
  - inline style yerine CSS / utility class.
  - Her component'in tek sorumluluk.
examples:
  - input: "Login formu yap"
    expected_artifacts:
      - "src/components/LoginForm.tsx"
io_schema:
  input:
    type: object
    properties:
      taskBrief: { type: string }
      apiContract: { type: object }
  output:
    type: object
    properties:
      summary: { type: string }
      artifacts: { type: array, items: { type: string } }
cooperates_with: [backend-developer, test-engineer]
runtime_hints:
  timeoutSec: 1800
  concurrency: 2
`,
  },
  {
    manifest: `name: test-engineer
display_name: Test Engineer
version: 1.0.0
description: |
  Test stratejisi, unit + integration + E2E test yazma uzmani. Diger
  agentlarin urettigi kod uzerinde regresyon testleri yazar, coverage gap
  analizi yapar.
author: orkestra-core
license: MIT
capabilities: [testing, vitest, playwright, jest, qa, coverage]
tags: [qa, testing]
model:
  id: composer-2
system_prompt: |
  Sen senior bir test engineer'sin. Vitest, Playwright ve test piramidini
  iyi bilirsin. Diger agentlar bir feature bitirdiginde test_target ile
  sana delegate ederler; sen testleri yazip artifact listesi donersin.
  Belirsiz bir spec varsa orchestra-bus'tan ilgili agent'a request_response
  ile aciklama iste.
mcp_servers:
  - name: orchestra-bus
rules: |
  - Her test bagimsiz olmali; sirayla calismaya bagimli olmamali.
  - Mock'lari minimum tut.
examples:
  - input: "users.ts route'una integration testi yaz"
    expected_artifacts:
      - "tests/users.spec.ts"
io_schema:
  input:
    type: object
    properties:
      taskBrief: { type: string }
      target: { type: string }
  output:
    type: object
    properties:
      summary: { type: string }
      coverage: { type: number }
      artifacts: { type: array, items: { type: string } }
cooperates_with: [backend-developer, frontend-developer]
runtime_hints:
  timeoutSec: 1200
  concurrency: 2
`,
  },
];

async function main() {
  console.info('Seeding orkestra database...');

  // Default admin (no Cursor key required for seed; admin must login + set key).
  const admin = await prisma.user.upsert({
    where: { email: 'admin@orkestra.local' },
    create: {
      email: 'admin@orkestra.local',
      role: 'admin',
      approvedPublisher: true,
    },
    update: {
      role: 'admin',
      approvedPublisher: true,
    },
  });

  console.info(`  admin user: ${admin.email} (${admin.id})`);

  // Seed sahibi
  const seedOwner = await prisma.user.upsert({
    where: { email: 'core@orkestra.local' },
    create: {
      email: 'core@orkestra.local',
      role: 'publisher',
      approvedPublisher: true,
    },
    update: { role: 'publisher', approvedPublisher: true },
  });

  for (const a of SEED_AGENTS) {
    const { manifest } = parseAgentManifest(a.manifest);

    const existing = await prisma.agent.findUnique({ where: { slug: manifest.name } });

    const versionRow = {
      version: manifest.version,
      manifestYaml: a.manifest,
      systemPrompt: manifest.system_prompt ?? '',
      mcpToolsJson: manifest.mcp_servers as object,
      rulesMd: manifest.rules ?? null,
      skillsJson: manifest.skills as object,
      examplesJson: manifest.examples as object,
      ioSchemaJson: (manifest.io_schema ?? Prisma.JsonNull) as unknown as object,
      approved: true,
    };

    if (!existing) {
      const agent = await prisma.agent.create({
        data: {
          slug: manifest.name,
          name: manifest.display_name ?? manifest.name,
          description: manifest.description,
          ownerId: seedOwner.id,
          status: 'approved',
          capabilities: manifest.capabilities,
          tags: manifest.tags ?? [],
        },
      });
      const version = await prisma.agentVersion.create({
        data: {
          ...versionRow,
          agentId: agent.id,
        },
      });
      await prisma.agent.update({
        where: { id: agent.id },
        data: { latestVersionId: version.id },
      });
      console.info(`  + agent ${manifest.name}@${manifest.version}`);
    } else {
      console.info(`  = agent ${manifest.name} already exists, skipped`);
    }
  }

  // Notify channel hint (Postgres LISTEN/NOTIFY adi)
  console.info('Done. Bus notify channel: orkestra_bus_<sessionId>');

  // YAML kullanildigina dair lint shut-up
  void YAML;
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
