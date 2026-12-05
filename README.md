# Albi’s kaffekort

Et digitalt kaffekort: hver 7. kop kaffe er på huset.

## Sådan bruges det

**Kunden**
1. Går ind på forsiden (fx via en QR-kode på disken) og trykker "Opret mit kort".
2. Får sit eget kort på et personligt link og gemmer det på hjemmeskærmen.
3. Viser kortets QR-kode (eller den 6-tegns kode) ved kassen. Klippene dukker op på kortet med det samme.

**Personalet**
1. Åbner `/personale` på kassens tablet eller telefon og logger ind med adgangskoden (login varer 12 timer).
2. Scanner kundens QR-kode med kameraet eller taster koden.
3. Trykker +1 til +4 klip. Når kortet er fuldt, trykker de "Indløs gratis kop", og kortet starter forfra.

**Infosiden (`/info`)**
QR-koden på A5-skiltet peger på `/info`. Ejeren retter overskrift, tekst og knap under "Infoside bag QR-koden" i overblikket, eller sender siden videre til en anden https-adresse. Skiltet skal derfor ikke trykkes om, når teksten ændres. Overblikket viser også, hvor mange gange siden er åbnet. Bemærk: QR-koden indeholder Railway-adressen, så den adresse skal blive ved med at virke, også hvis I senere får jeres eget domæne.

Kun personalet kan give klip, og serveren tjekker alt. Kunder kan altså ikke give sig selv klip.

## Kør det

Kræver Node.js 22.13 eller nyere.

```
npm install
STAFF_PASSWORD='en-god-adgangskode' SESSION_SECRET='lang-tilfældig-tekst' NODE_ENV=production npm start
```

| Variabel | Betydning |
|---|---|
| `STAFF_PASSWORD` | Personalets adgangskode (påkrævet, mindst 6 tegn) |
| `ADMIN_PASSWORD` | Valgfri ejerkode til overblikket på `/admin`. Uden den kan personalekoden også se overblikket |
| `SESSION_SECRET` | Hemmelig nøgle til login-cookies. Sæt den fast, ellers logges personalet ud ved genstart |
| `STAMPS_NEEDED` | Antal klip før gratis kop (standard 6, dvs. hver 7. kop gratis) |
| `WELCOME_STAMPS` | Gratis klip når kunden opretter et kort (standard 1, sæt 0 for at slå fra) |
| `CROISSANT_CAP` | Maks croissanter pr. kunde pr. måned for at dele (standard 2, sæt 0 for at slå deling fra) |
| `CROISSANT_DAYS` | Dage før en croissant udløber (standard 30) |
| `DB_PATH` | Hvor databasen gemmes (standard `data/albis.db`) |
| `PORT` | Standard 3000 |
| `NODE_ENV=production` | Slår sikre cookies til. Kræver HTTPS |

Alle data ligger i én SQLite-fil (`data/albis.db`). Den skal ligge på en disk, der overlever genstart, og bør tages backup af.

## Hosting

Appen skal køre på en server med HTTPS (kameraet virker kun over HTTPS) og en vedvarende disk, fx Fly.io med et volume, Railway, Render med disk, eller en lille VPS.

### Railway (anbefalet)
1. Opret en konto på railway.com med GitHub, og vælg **New Project → Deploy from GitHub repo → Kaffekort**.
2. Højreklik på tjenesten → **Attach volume**, mount path `/data`.
3. Under **Variables** tilføjes:
   - `STAFF_PASSWORD` = personalets adgangskode
   - `SESSION_SECRET` = en lang tilfældig tekst
   - `DB_PATH` = `/data/albis.db`
   - `NODE_ENV` = `production`
4. Under **Settings → Networking** trykkes **Generate Domain** (eller tilføj eget domæne, fx `klip.albis.dk`).
5. Kundesiden er domænet, personalesiden er domænet + `/personale`.
