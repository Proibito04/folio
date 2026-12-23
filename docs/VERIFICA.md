# Folio / ForStudy · rapporto di verifica

**23 dicembre 2026 · branch locale `feat/folio-learning` · roadmap iniziale fino a `0a8074b` e aggiornamento al formato 3**

L’implementazione da M0 a M8, compresa M1.1, ha superato i controlli locali su build di produzione. La base del repository coincideva con il commit `05c2756` della [roadmap originale](Folio_Milestones.md). Il lavoro è in una copia Git separata. Nessun push, merge, riavvio del servizio o accesso alla libreria di produzione. Il [registro delle verifiche](../ROADMAP.md) riporta i risultati intermedi.

Le prove coprono le regole del prodotto, i salvataggi e i percorsi dello studente. La verifica del beneficio didattico richiede le prime dieci sessioni dello studente e i ripassi successivi. Le misure dell’IA riportate qui usano risposte simulate.

## Aggiornamento successivo alla roadmap

La verifica originale documenta il formato 2. Nel [formato 3](generation.md) una lezione riunisce i moduli correlati, la pausa tra le parti è facoltativa e le nuove scelte multiple sono gruppi progressivi da 3 a 5 quesiti. Il [registro aggiornato](../ROADMAP.md) riporta i risultati della nuova suite. Per il pilota controllare in particolare la completezza della spiegazione, i tempi di ogni gruppo e gli errori a distanza.

## Risultati per milestone

| Fase | Stato e commit principale | Funzionalità e verifica |
| --- | --- | --- |
| M0 | Verificata · `46dc403` | Piano salvato con identificatori stabili, fase, tempi e obbligatorietà. La ripresa mantiene il passaggio, le opzioni e la bozza. Test su scritture complete e parziali, conflitti, pausa, perdita di rete, interruzione e doppia chiusura. |
| M1 | Verificata · `79d522d` | Ordine casuale delle nuove alternative salvato una sola volta insieme a chiave e spiegazione. Soluzione sotto il pulsante, navigabile da tastiera. La prossima attività resta visibile con ripassi in scadenza. Verificati posizione, scorrimento, riprova e ricarica. |
| M1.1 | Verificata · `d6021f0` | Profondità per obiettivo e predefinita per parte. «Troppo specifica» con anteprima, esclusione puntuale, «Solo concetti», salto e annullamento. Segnalazione di errori separata. Provati il caso ISO, la sostituzione a sessione aperta, l’assenza di rete, la conservazione di scadenza e bozze, le rubriche e il ricalcolo dello storico utile. |
| M2 | Verificata · `68e2bcf` | Formati da 50 e 90 minuti, recupero degli esercizi, riepilogo separato, scelta con motivazione breve e varianti di riserva. Lingua fissata all’accodamento, indipendente dalla lingua della risposta. Test su parti incomplete, formati errati, correzione tardiva, pausa, scadenza e vecchie lezioni bilingui. |
| M3 | Verificata · `2b2f18a` | Ripassi da 5, 10 e 15 minuti per abilità, con una prima domanda per ogni argomento prima del secondo giro. «Già ripassato?» usa una verifica locale. Provati successo, errore, suggerimenti, cambio di giorno, due schede, salto e ripasso senza richieste al modello. |
| M4 | Verificata · `5a34504` | Valutazione della materia e inglese in parallelo. Modello e ragionamento configurabili per ruolo, gestione dei modelli indisponibili e nuovo tentativo per il solo inglese. Provati entrambi gli ordini di arrivo, errori, cancellazioni e risposte tardive. |
| M5 | Verificata · `978a56b` | Evidenziazioni e commenti su lezioni, testo estratto e livello testuale PDF.js. Verificati passaggi identici in posizioni diverse, modifica, ritorno alla citazione, ricarica, tastiera, zoom, temi e note sulle scansioni. |
| M6 | Verificata · `27ffae8` | «Chiedi» con anteprima della citazione, modello dedicato e ritorno alla fonte. «Interrogami su questo» propone una domanda che richiede approvazione. Provati contesto inviato, aiuti, revoca del consenso, cambio di corso, citazioni obsolete e fonti escluse. |
| M7 | Verificata · `f3d1359` | Statistiche su prove a distanza, errori, avanzamento, tempo per fase e ripasso mirato. Verificati denominatore, prove già viste, aiuti, intervallo interrotto da pratica recente, periodo, storico incompleto e corso vuoto. |
| M8 | Verifica tecnica completata · `7c0bdb9`, `0a8074b` | Protezioni su consenso e fonti, ripristino SQLite, flussi completi, schermate e strumentazione della «Prova personale». L’esperimento «Mostra opzioni» è attivo su un sottoinsieme dei nuovi ripassi. Le osservazioni reali restano da raccogliere. |

## Come cambia una sessione

| Formato | Studio | Pratica sul nuovo materiale | Pausa | Limite |
| --- | ---: | ---: | ---: | ---: |
| Parte singola | 35 min | 15 min | — | 50 min |
| Modulo intero | 28 + 28 min | 12 + 12 min | 10 min facoltativi | 90 min |

Il rapporto **70/30** riguarda il tempo attivo pianificato. Ogni parte ha fino a nove minuti di pratica di base, inclusi i controlli durante la lettura e il tempo di correzione. La parte singola può dedicare sei minuti a un riepilogo scritto. Nel modulo intero, A ha tre minuti di consolidamento e B tre minuti per collegare le parti. Un solo obiettivo idoneo consente un riepilogo locale chiaramente indicato. Con soli concetti è prevista un’autoverifica orale facoltativa. Le parti brevi possono finire prima.

Quando termina A, anche in anticipo, o al minuto 40 Folio conserva il lavoro. B è disponibile immediatamente. Se A termina prima, lo studente può chiudere il blocco e studiare B in un’altra sessione. Le attese rientrano nella durata complessiva. Le bozze rimaste alla scadenza sono recuperabili e il tempo attivo è contabilizzato una sola volta. Interrompere deliberatamente con conferma rimane diverso da salvare e uscire.

Una consegna errata completa quel lavoro e apre una lacuna. Saltare lascia il lavoro in sospeso. Una risposta senza voto non certifica l’abilità. Riepiloghi, recuperi e ripassi hanno azioni distinte. La pianificazione prevede al massimo una risposta estesa e una motivazione di una frase. Le scelte errate ricevono la spiegazione associata alla specifica alternativa.

## Decisioni tecniche

- **Sessioni e generazione.** Il piano della sessione e il piano degli esercizi sono costruiti in TypeScript. Il modello riempie i formati richiesti. Il server valida identificatori, obiettivi, fonti, opzioni, rubriche e copertura. Conserva il lavoro valido e permette di riprendere le sole parti mancanti. Le riserve restano fuori dal denominatore della lezione. [Piani, lingua e richieste](generation.md).
- **Profondità.** La preferenza dell’obiettivo prevale su quella della parte. Il requisito effettivo guida selezione, generazione, criteri di correzione, chiarimenti, riepiloghi e ripassi. Una modifica sospende le domande incompatibili e ricalcola le prove utilizzabili. Gli originali rimangono disponibili. È possibile richiedere una singola sostituzione o una verifica di partenza. [Profondità e calendario](scope-review.md).
- **Ripasso.** La selezione privilegia gli errori commessi con molta sicurezza e l’abilità ancora debole. Il calendario iniziale usa intervalli di 1, 3, 7 e 14 giorni. Servono due giorni distinti e le abilità richieste. Una verifica rapida è valutabile una volta per obiettivo e giorno locale. Solo un primo invio corretto senza aiuti e senza altre lacune può spostare la scadenza. Il server verifica data, revisione, risposta e aiuti.
- **IA e riservatezza.** Ogni risposta scritta è associata a un identificatore prima delle richieste. Il revisore di inglese riceve il solo testo dello studente. Il giudizio sulla materia può comparire subito. Il processo ammette sei richieste concorrenti, al massimo quattro di generazione in background, con precedenza alle richieste interattive. Autorizzazione originale, corso, profondità e disponibilità del materiale sono ricontrollati per evitare l’uso di risposte obsolete.
- **Annotazioni e contesto.** Citazione, posizione, contesto adiacente e revisione restano nel corso, separati dal testo per l’IA. «Chiedi» verifica il passaggio sul server e limita le pagine lunghe a 6.000 caratteri attorno alla selezione. Gli aiuti pertinenti sono registrati. Le proposte approvate risultano già viste. [Guida a note e conversazioni](annotations.md).
- **Misurazione.** La ritenzione usa la prima risposta valutata senza aiuto su una variante nuova, almeno tre giorni di calendario dopo l’ultima prova valutata sulla stessa abilità dello stesso obiettivo. Errori e risposte parziali entrano nel denominatore. Ripetizioni, aiuti e indicatore storico sono separati. Se il denominatore è vuoto compare «Dati insufficienti». [Regole e protocollo](statistics.md).

## Controlli eseguiti

Ambiente con Node.js 24.18.0, Next.js 16.5.3, dipendenze installate con `npm ci`, SQLite temporanei e provider simulato. La suite iniziale contava 94 test superati. Non sono state aggiunte dipendenze.

| Comando | Esito dell’ultima esecuzione integrata |
| --- | --- |
| `npm run check` | TypeScript superato |
| `npm test` | 217 superati, 0 falliti, 0 saltati, circa 8 secondi |
| `npm run build` | Build di produzione riuscita, 13 pagine statiche generate |
| `npm run test:e2e` | 61 superati in 2,3 minuti su Chromium, 4 processi di test e 7 server locali isolati |
| Prettier e `git diff --check` | Formattazione del codice modificato e controllo degli spazi superati |

Le revisioni e i test aggiuntivi hanno fatto emergere problemi di attribuzione di aiuti e ripassi, salvataggi in conflitto, associazione delle correzioni tardive, fonti duplicate, uscita anticipata da A e recupero di una bozza dopo B. Le correzioni sono incluse nella suite finale.

Le prove browser coprono la [sessione completa](../tests/learning.spec.ts), il [percorso guidato](../tests/path.spec.ts), il [ripasso](../tests/review.spec.ts), le [annotazioni e il dialogo](../tests/annotations.spec.ts), le [statistiche](../tests/statistics.spec.ts), la [rivelazione delle opzioni](../tests/options.spec.ts) e i [flussi precedenti](../tests/flows.spec.ts). Gli scenari lunghi avanzano l’orologio del browser in modo controllato. Un passaggio interattivo aggiuntivo ha verificato navigazione, profondità, avvio del modulo, uscita, ricarica e ripresa anche a 320 px. Le verifiche a larghezza mobile usano Chromium. Non sono state effettuate prove su telefoni fisici.

## Dati, compatibilità e ripristino

Nessuna migrazione SQL distruttiva e nessuna nuova tabella. I campi facoltativi estendono i documenti JSON in `state`, `paths` e `contents`. Le preferenze di profondità hanno versione 1. Le nuove generazioni usano la versione 3. Gli esercizi e i piani accodati in versione 2 conservano il formato originale. La lettura non rigenera i corsi precedenti. Le lezioni bilingui mantengono ordine, indici, lingua, risposte e bozze. Un vecchio ripasso può essere identificato dalla sessione conclusa. La ripartizione storica dei tempi resta sconosciuta quando mancano dati affidabili.

La [prova su SQLite](../tests/course.test.ts) crea una lezione bilingue sospesa con allegato, nota, storico e bozza. Apre il corso prima della prima scrittura, verifica che la sola lettura lasci intatto il contenuto, esegue un salvataggio additivo e riapre in sola lettura la copia ottenuta con `VACUUM INTO`. Confronta stato, contenuto e allegato e ottiene `ok` da `PRAGMA quick_check`.

I [test di distribuzione](../tests/autodeploy.test.ts) usano repository temporanei e un servizio simulato. Verificano backup coerente e ripristino della build e delle dipendenze precedenti dopo un avvio fallito. Il meccanismo esistente mantiene le ultime tre copie. Il [procedimento di recupero](../README.md#logs-and-recovery) resta invariato. Il rilascio su main richiede approvazione esplicita.

## Prestazioni osservate in simulazione

Le [misure dettagliate](generation.md#misure-con-provider-locale-simulato) usano due parti sintetiche di Network Security nel formato 2. Il formato 3 genera più alternative nella stessa richiesta. Le misure di volume del formato 2 non sono stime del costo dei nuovi gruppi. I byte misurano il JSON UTF-8. Non permettono di ricavare il numero di token fatturati.

| Confronto | Risultato |
| --- | --- |
| Stessi esercizi, da due lingue a una, senza riserve | Da 6.696 a 6.016 byte, 680 in meno (10,2%) |
| Una lingua con due riserve | 7.222 byte, 526 in più rispetto al bilingue senza riserve |
| Preparazione e lettura dei flussi simulati, 50 ripetizioni | Mediane di 0,249 ms, 0,233 ms e 0,246 ms rispettivamente per bilingue, italiano e italiano con riserve |
| Prima valutazione disponibile, con ritardi artificiali di 40 ms per la materia e 120 ms per l’inglese | Da 121,5 ms con la richiesta combinata a 40,6 ms con richieste parallele. Entrambe concluse a 120,1 ms |
| Ordine inverso, con materia più lenta | Giudizio disponibile a 121,0 ms |
| Istruzioni, dati e risposte per una consegna in inglese | Da 2.901 a 3.800 byte complessivi separando le richieste |

Il simulatore precedente produceva meno esercizi e meno metadati. Il confronto a parità di contenuti isola l’effetto della lingua e delle riserve. La separazione può anticipare il giudizio quando l’inglese è più lento e aumentare i dati scambiati. Rete, inferenza, qualità didattica delle domande, token e costo effettivo richiedono un account autorizzato e materiali rappresentativi.

## Pilota e limiti residui

In **Statistiche → Prova personale** Folio raccoglie localmente le prime dieci sessioni di studio idonee per corso, incluse le interruzioni. Esclude ripassi, sole verifiche di partenza, recuperi e soli riepiloghi. I risultati successivi restano associabili all’ultima lezione pertinente. Il pannello confronta il limite del formato, la stima dei passaggi, il tempo trascorso e quello attivo, il lavoro mancante, l’accuratezza a distanza e gli errori dopo una verifica rapida superata. I casi in attesa di riscontro sono distinti dagli esiti osservati. Non viene inviata telemetria di apprendimento esterna.

Per l’esperimento **Mostra opzioni** è stata scelta una quota di circa un quinto delle scelte idonee nei nuovi ripassi ordinari. L’assegnazione è stabile alla ricarica. La rivelazione registra il tempo attivo precedente senza assegnare credito. Il confronto usa frazioni e denominatori per i due gruppi. Un clic non prova che lo studente abbia davvero recuperato la risposta dalla memoria.

Dopo le prime dieci sessioni, confrontare formati, argomenti e abilità simili. Se il tempo manca spesso, ridurre prima il lavoro facoltativo e correggere le stime. Se dopo una verifica superata si ripresenta lo stesso errore, rivedere le alternative o provare un breve richiamo. Un campione così piccolo serve a individuare problemi da approfondire. Nessun guadagno didattico è stato misurato in questa verifica.

Tre limiti operativi meritano attenzione.

- I controlli locali usano metadati e testo. Domande parafrasate, implicazioni indirette e copie di esami con testo alterato dall’OCR possono sfuggire al riconoscimento. Verificare su un campione di materiali reali la qualità dei distrattori, le esclusioni e i riferimenti. Restano esclusi gli esami riservati identificati e le copie riconoscibili per identificatore, impronta, pagina o domanda normalizzata.
- Le scansioni prive di testo consentono note di pagina. Senza supporto CSS Custom Highlight restano elenco e navigazione. Una citazione modificata può richiedere il ricollegamento manuale.
- Le proposte di «Interrogami» in attesa restano in memoria per un massimo di dieci minuti. Dopo un riavvio del processo può essere necessario richiedere nuovamente la generazione delle parti mancanti. Le parti salvate restano disponibili.

## Schermate

Tutti gli esempi usano corsi e risposte sintetici. Le frazioni mostrate illustrano l’interfaccia.

### Nuovo indice per lezione e quesiti progressivi

Nell'esempio sintetico sui firewall, il gruppo comprende i cinque capitoli originali. I 12 obiettivi già affrontati su 30 risultano visibili anche a gruppo chiuso. L'apertura permette di raggiungere tutti i capitoli.

![Il raggruppamento dei cinque capitoli Firewall nella scheda Course](screenshots/firewall.png)

![Una lezione con un modulo da due parti e un modulo da una parte](screenshots/lezioni.png)

![Una sola consegna per tre quesiti progressivi a 390 px](screenshots/quiz-progressivo.png)

### Oggi, prossima attività e ripasso indipendente

![Oggi con il lavoro da completare e il ripasso separato](screenshots/oggi.png)

### Percorso e sessione da 90 minuti

![Scelta del modulo e della durata](screenshots/modulo.png)

![Lettura della prima parte con tempo residuo](screenshots/lezione.png)

### Profondità ed esclusioni su schermo piccolo

| Profondità dell’obiettivo | Anteprima di Troppo specifica |
| --- | --- |
| ![Livello e dettagli richiesti](screenshots/profondita.png) | ![Esclusione dei codici ISO](screenshots/troppo-specifica.png) |

### Annotazioni, conversazione e richiamo

![Annotazioni nel lettore PDF](screenshots/annotazioni.png)

| Domanda sulla selezione | Ripasso con richiamo prima delle opzioni |
| --- | --- |
| ![Chiedi e Interrogami](screenshots/dialogo.png) | ![Mostra opzioni](screenshots/opzioni.png) |

### Statistiche e accesso al ripasso

![Ritenzione e lacune del corso di esempio](screenshots/statistiche.png)
