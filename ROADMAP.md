# Folio · verifica del percorso

Base verificata il 23 dicembre 2026, commit 05c2756. La [roadmap originale](docs/Folio_Milestones.md) contiene i criteri di accettazione. Tutto il lavoro avviene sul branch locale `feat/folio-learning`, separato dalla copia di partenza. Nessuna pubblicazione automatica.

## Registro di implementazione

- [x] M0 · Piano stabile, prove, tempi per fase, salvataggi e compatibilità.
- [x] M1 · Ordine delle opzioni, soluzione accessibile, prossima lezione.
- [x] M1.1 · Profondità, esclusioni, sostituzioni e rivalutazione delle prove.
- [x] M2 · Sessioni da 50 e 90 minuti, lingua, esercizi e varianti.
- [x] M3 · Ripassi separati e verifica rapida con vincolo giornaliero.
- [x] M4 · Correzione inglese indipendente, modelli e gestione degli errori.
- [x] M5 · Evidenziazioni e note su testo, lezioni e PDF.
- [x] M6 · Conversazioni ancorate e verifica del contesto.
- [x] M7 · Statistiche di ritenzione e accesso alle attività.
- [x] M8 · Pilota, regressioni, verifica visiva e rapporto.

## Verifiche e problemi aperti

- Base pulita, nessun cambiamento rispetto alla roadmap. Node 24.18.0, npm ci, controllo TypeScript riuscito e 94 test di partenza superati.
- SQLite isolato e provider simulato. Build di produzione e verifiche browser completate dopo l’integrazione.
- Il pilota sulle prime dieci sessioni reali richiede l'uso da parte dello studente. Le prove sintetiche non misurano il guadagno didattico.
- M0. Test dedicati per piano salvato, risposte indicizzate, attribuzione del tempo, chiusura e conflitti di revisione. Aggiunte verifiche browser per pausa e interruzione.
- M0 verificata sulla copia in staging. TypeScript e 98 test superati.
- M1. TypeScript e 100 test superati. Aggiunta la verifica Playwright a 375 e 1280 px per posizione, tastiera, riprova e persistenza delle opzioni.
- M0 e M1. Build di produzione e 4 verifiche Playwright superate, incluse pausa, interruzione e apertura della soluzione a 375 e 1280 px. Chromium completo installato usato al posto della shell assente. La revisione ha individuato perdita di bozze, aiuti e attribuzione di ripassi storici, corretti in M1.1. Verifiche residue su tempi, generazione e risposte tardive in M2 e M4.
- M1.1. Controllo TypeScript e 106 test superati. Esempi ISO, contenuti esclusi, storico, conferma concettuale, ripristino di piano, scadenza e bozza. Generazione mirata e verifica integrata dei ripassi proseguono in M2 e M3.
- M2. TypeScript e 116 test superati. Fixture dei due formati con 540 secondi di pratica di base, varianti, casi ridotti, ricaricamento e scadenza. La correzione di inglese resta separata nel passo M4.
- M3. TypeScript e 122 test superati. Vincolo giornaliero e controllo sul server del risultato, dei suggerimenti e della scadenza. La verifica in browser copre errore, successo e ripasso senza richieste al modello.
- M4. TypeScript e 131 test superati. Risposta immutabile, blocco delle richieste duplicate, identificazione per tentativo e salvataggi fuori ordine. Confronto su fixture in docs/generation.md.
- M5. TypeScript e 136 test superati. Playwright verifica citazioni ripetute, tastiera, zoom, tema, modifica, salto e ricaricamento senza inviare note al modello.
- M6. TypeScript e 147 test superati. Verificati in browser contesto, indizio, collegamento alla fonte e approvazione della domanda. La verifica integrata preliminare ha superato 46 scenari Playwright. Corrette anche le incompatibilità con le varianti e il cambio di profondità rilevate nella revisione.
- M7. TypeScript e 167 test superati. Playwright su desktop e 375 px verifica scelta del periodo, risultati a distanza, riepiloghi e accesso diretto al ripasso della singola abilità. Rivisti inclusione degli obiettivi guidati, conteggio dei recuperi e classificazione dei ripassi autonomi.
- M8, revisione di sicurezza e compatibilità. Ricontrollati il consenso originale e la disponibilità di pagine, corsi e domande prima e dopo le chiamate. Una copia riconoscibile di un esame riservato resta esclusa. Le prove concettuali non certificano un nuovo requisito da esame. Verificati anche la revoca di una proposta scartata e il collegamento alle scansioni. Suite intermedia su dati temporanei con 195 test superati.
- M8, verifica finale del codice `0a8074b`. Superati `npm run check`, `npm test` (198 su 198), `npm run build` e `npm run test:e2e` (58 su 58, 2,2 minuti). Verificati uscita anticipata da A, recupero della bozza dopo B, sostituzione durante lo studio, esperimento «Mostra opzioni», conflitti di salvataggio e ripristino SQLite. Controllo interattivo fino a 320 px. Nessun errore aperto nella suite.
- [Rapporto finale con nove schermate, misure e limiti](docs/VERIFICA.md). La strumentazione è attiva. Restano da misurare l’uso reale dei modelli e gli esiti delle prime dieci sessioni con i successivi ripassi. Nessun dato di produzione utilizzato.

## Aggiornamento dopo la prova locale · lezioni e difficoltà

- [x] Pausa facoltativa fra A e B. Verificati avvio immediato in anticipo e al minuto 40, ricarica, bozza e correzione tardiva.
- [x] Nuove scelte multiple in gruppi di 3–5 quesiti progressivi. Un invio, correzione dettagliata, un tentativo e un avanzamento. Ripassi ordinati dopo la selezione, varianti di «Interrogami» e verifica rapida con identificatore condiviso. Le consegne del formato 2 restano valide.
- [x] Raggruppamento per lezione in Course e Percorso. Moduli di una o due parti, accoppiamento delle proposte brevi, modifica manuale e recupero delle sole pagine mancanti. Verificate le sezioni Firewall con 30 obiettivi e 12 prove sintetiche, l'esempio obbligatorio per i casi applicativi, il recupero dei soli contenuti assenti e le pagine escluse con motivazione.
- [x] Revisione indipendente e regressioni. Corretti l'invio di chiarimenti molto lunghi, la variante di ripasso singola, le modifiche concorrenti da schede diverse, la conservazione di argomenti manuali e sessioni e la suddivisione di capitoli del programma importati in più momenti. Verificate le larghezze 320, 375, 780 e 1280 px in Chromium. Aggiunte [tre schermate di esempio](docs/VERIFICA.md#nuovo-indice-per-lezione-e-quesiti-progressivi).
- [x] TypeScript, 217 test automatici, build di produzione, Prettier e controllo degli spazi superati. Il database dell'anteprima preesistente restituisce lo stesso stato prima e dopo l'aggiornamento. L'anteprima del formato 3 usa una libreria temporanea separata.
- [x] Suite finale con `npm run test:e2e` sulla build di produzione in una copia isolata. Superati tutti i 61 scenari Playwright in 2,3 minuti, compresi riunione e separazione delle lezioni da telefono, ricarica di un gruppo parzialmente compilato e programma ufficiale con argomenti non consecutivi.
- [ ] Verifica didattica sul materiale reale. Valutare corrispondenza tra lezione e fonti, completezza delle competenze, progressione semantica, durata dei gruppi e ritenzione durante il pilota.
