# Kenniskaart

Een persoonlijke kenniskaart van vrienden en familie: een soort *love map* (à la Gottman), maar dan voor al je relaties. Je legt per persoon vast wat je weet (interesses, voorkeuren, dromen, zorgen, cadeau-ideeën…), wanneer ze jarig zijn, en hoe iedereen met elkaar verbonden is.

## Wat het kan

- **Interactieve graaf** van alle mensen en hun onderlinge relaties (familie, vrienden, werk…), gekleurd per kring. Klik op iemand om in te zoomen op diens eigenschappen; klik op een eigenschap (bv. *pizza*) om te zien wie die nog meer heeft. Een kruimelpad en de knop *Overzicht* (of `Esc`) brengen je terug.
- **Zoeken door alles**: namen, interesses, voorkeuren, notities, groepen en relaties (`/` om te zoeken). Treffers lichten op in de graaf.
- **Profielen** met love-map-categorieën: interesses, houdt van / niet van, eten & drinken, cadeau-ideeën, dromen & doelen, zorgen & stress, werk, levensverhaal, gezondheid, en *om op terug te komen*. Eigen categorieën kan ook. Meerdere waarden scheid je met komma's (*pizza, curry, ijsjes*); wie dezelfde waarde heeft, hangt in de graaf aan dezelfde knoop.
- **Groepen & context**: hoe iemand in je leven past (*studieclub*, *via Sanne*, *kan oppassen*). Klik erop en je ziet wie er nog meer bij hoort.
- **Relaties** met richting waar dat nodig is (`ouder van` ↔ `kind van`). Er is een "Ik"-knoop, zodat je ook je eigen band met iedereen vastlegt.
- **Binnenkort**: verjaardagen en belangrijke data (jaarlijks of eenmalig) in de komende 90 dagen.
- **Kennisgaten**: wie je het minst kent, met een vraag om eens te stellen.
- **Backup**: alles downloaden als JSON en terugzetten via het ⋯-menu.
- Inloggen met één wachtwoord; donkere modus volgt je systeem.

## Techniek

Node.js (≥ 24, gebruikt de ingebouwde `node:sqlite`) + Express. Alle data staat in één SQLite-bestand (`kenniskaart.db`). De frontend is plain JavaScript met [vis-network](https://visjs.github.io/vis-network/) voor de graaf; geen build-stap.

## Lokaal draaien

```powershell
npm install
copy .env.example .env   # en zet APP_PASSWORD
npm run dev
```

Open daarna http://localhost:3000. De database komt in `./data/`.

## Hosten op Railway

1. Maak in Railway een nieuw project → **Deploy from GitHub repo** en kies deze repo.
2. Zet bij de service onder **Variables**:
   - `APP_PASSWORD`: een sterk wachtwoord (verplicht).
   - optioneel `SESSION_SECRET`: een lange willekeurige string. Zonder dit worden sessies ongeldig zodra je het wachtwoord wijzigt (wat ook handig kan zijn).
3. Voeg een **Volume** toe aan de service (rechtermuisklik op de service → *Attach volume*), met mount path bv. `/data`. Railway zet dan `RAILWAY_VOLUME_MOUNT_PATH`, en de app bewaart de database daar. **Zonder volume ben je je data kwijt bij elke deploy.**
4. Onder **Settings → Networking** een publiek domein genereren.

Houd het aantal replicas op 1 (SQLite op een volume is voor één instantie).

### Backups

Download af en toe een backup via ⋯ → *Backup downloaden*. Railway kan ook zelf snapshots van het volume maken (*Volume → Backups*).

## Privacy

Dit zijn gegevens over andere mensen. Kies een sterk wachtwoord, deel de URL niet, en bewaar backups veilig. De pagina vraagt zoekmachines om niet te indexeren.
