# Orkestra Marketplace

Cursor IDE icin orkestra mantigiyla calisan agent marketplace platformu.

Bir kullanici Cursor icindeki extensiona gorev verir. **Conductor** (orkestra sefi) gorevin parcalarini analiz eder, marketplace'ten uygun agentlari arar, **Cursor Cloud Agent** olarak spawn eder ve agentlari **Orchestra Bus** (paylasilan HTTP MCP) uzerinden birbiriyle konusturarak isi bitirir. Ihtiyac duyulan ama olmayan bir agent varsa kullaniciya sorar; onayli kullanicilar yeni agent yayinlayabilir, admin onayindan gecince kataloga eklenir.

## Mimari

```
+-----------------------------+        +-----------------------------+
|  Cursor IDE (Extension)     |        |  Backend (Fastify + PG)     |
|                             |        |                             |
|  Webview UI <-> Conductor   | <----> |  REST API + Orchestra Bus   |
|       (local Cursor SDK)    |        |       (HTTP MCP server)     |
+-----------------------------+        +--------+--------------------+
                                                |
                                                v
                                       +-----------------+
                                       | Cursor Cloud    |
                                       | Agents (workers)|
                                       +-----------------+
```

## Paketler

- `packages/shared` - Zod schema'lar, mesaj tipleri, REST contract'lari
- `packages/backend` - Fastify REST API + Orchestra Bus MCP + Prisma + Cursor SDK adapter
- `packages/extension` - Cursor/VS Code extension (webview React UI + Conductor agent runner)
- `packages/admin` - Next.js admin onay paneli
- `agents/` - Built-in seed agentlar (manifest klasorleri)

## Hizli Baslangic

```bash
# 1. Bagimliliklari kur
pnpm install

# 2. Postgres ayaga kalkar
cp .env.example .env
pnpm db:up

# 3. Sema migrate + seed
pnpm db:migrate
pnpm db:seed

# 4. Backend
pnpm --filter @orkestra/backend dev

# 5. Admin (yeni terminal)
pnpm --filter @orkestra/admin dev

# 6. Extension build (yeni terminal)
pnpm --filter orkestra-marketplace-vscode build
```

## Extension'i Cursor'a yukleme (3 yol)

### A) Geliştirici modu (Extension Host) - en hizli

1. Cursor'da `packages/extension` klasorunu **ayri bir pencere** olarak ac
   (`File > Open Folder > .../orkestra-marketplace/packages/extension`).
2. `F5` tusu (veya `Run > Start Debugging`) - yeni bir Cursor penceresi acilir
   (basliginda "[Extension Development Host]" yazar).
3. Yeni pencerede **Cmd/Ctrl+Shift+P** ile command palette'i ac, **"Orkestra"**
   yazinca tum komutlar gozukur (Sefi Calistir, Yeni Oturum Baslat, Cursor ile Giris, ...).
4. Build kullanmiyorsan once `pnpm --filter orkestra-marketplace-vscode build` calistir;
   `.vscode/launch.json` zaten `npm: build` task'ini preLaunch olarak kosar.

### B) VSIX paketleyip elle yukleme

```bash
cd packages/extension
pnpm build              # esbuild bundle + webview + transitive deps copy (~20MB)
pnpm package            # orkestra-marketplace-vscode-0.1.0.vsix uretir
```

> **Not:** `pnpm build` extension'in tum runtime bagimliliklarini
> (`@cursor/sdk`, `@modelcontextprotocol/sdk` ve transitive bagimliliklar)
> `dist/node_modules/` altina kopyalar. Aksi takdirde Cursor extension'i
> "Yukleniyor" durumunda kalir cunku `vsce --no-dependencies` paketleme
> sirasinda symlink-li pnpm `node_modules`'i atlar. Bu yontem self-contained
> bir VSIX uretir.

Cursor'da: **Extensions** sekmesi -> sag ust koseden `... -> Install from VSIX...`
ile dosyayi sec. Yeni komut paletinde her zaman gozukur.

### C) Symlink (development surekli yuklu kalsin)

```bash
ln -s "$(pwd)/packages/extension" ~/.cursor/extensions/orkestra.orkestra-marketplace-vscode-0.1.0
```

Cursor'i yeniden baslatinca extension yuklu olur.

## Kullanim - Orkestra Sefi

1. Backend (`pnpm --filter @orkestra/backend dev`) ve Postgres calisiyor olsun.
2. Cursor'da extension yuklu (yukaridakilerden biri).
3. **Cmd/Ctrl+Shift+P** -> **"Orkestra: Cursor ile Giris Yap"** -> tarayicida
   API key'i yapistir, deeplink ile geri don.
4. **Cmd/Ctrl+Shift+P** -> **"Orkestra: Sefi Calistir (Dashboard)"**
   (kisayol: **Cmd/Ctrl+Alt+O**). Editor sekmesinde Dashboard acilir.
   - **Genel Bakis**: aktif sessionlar, calisan agentlar, KPI'lar, hizli aksiyonlar
   - **Benim Agentlarim**: yayinladigin agentlar + onay durumlari
   - **Marketplace**: tum onayli agentlar, arama
5. **+ Yeni Sef Oturumu** dugmesi ile orkestra sefini baslat. Sef chat view'a
   gorev brief'i alir, gerekli agentlari marketplace'ten arar/spawn eder.

> Komut paletine "Orkestra" yazinca komutlar cikmiyorsa: extension yuklu degil
> ya da activate olmadi. **A) Extension Host** yontemi en garantilidir; basliginda
> "[Extension Development Host]" yazan pencerede komutlari ara.

## Giris akisi (Cursor ile)

Orkestra, Cursor SDK'yi kullaniyor; ve Cursor SDK su an sadece **API key** ile
yetkilendirme destekliyor (Pro hesabinin OAuth akisi public degil). Ama
Cursor Pro / Business hesabin oldugunda ayni dashboard'tan key alinir ve SDK
runs Pro kotani kullanir.

Akis tek seferlik ve deeplink uzerinden:

1. Komut paletinden **"Orkestra: Cursor ile Giris Yap"** komutunu calistir.
2. Tarayici acilir; **"Cursor Dashboard / Integrations"** butonuna tikla,
   key olustur ve forma email + key'i yapistir.
3. Backend key'i `Cursor.me()` ile dogrular, AES-256 ile sifreleyip saklar
   ve tarayiciyi `cursor://orkestra.orkestra-marketplace/auth?state=...`
   deeplink'i ile geri yonlendirir.
4. Extension URI handler state'i exchange ederek JWT'yi alir, secret
   storage'a koyar.

Tarayici acilamayan ortamlar icin **"Orkestra: Giris (Manuel API Key Yapistir)"**
komutu klasik input box akisini sunar.

## Gereksinimler

- Node.js 20.10+
- pnpm 9+
- Docker (Postgres icin)
- Cursor 1.0+ (extension test icin)
- Cursor hesabi (Pro / Business / Free hepsi calisir): [Integrations dashboard](https://cursor.com/dashboard/integrations)

## Detayli Mimari

[docs/architecture.md](docs/architecture.md) ve plan dosyasi `.cursor/plans/` altindaki orkestra plan dosyasidir.
