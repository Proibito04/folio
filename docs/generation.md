# Generazione dei moduli

All'accodamento Folio salva sul modulo la versione del formato, la lingua e l'ordine delle parti. Un tentativo successivo riutilizza queste impostazioni anche dopo un riavvio. Lo stesso contratto accompagna le parti salvate. I contenuti già presenti restano leggibili senza modificare gli indici delle risposte. Il processo locale gestisce fino a due moduli contemporaneamente per corso.

Ogni operazione inviata al modello ha un marcatore stabile tra parentesi quadre. Il provider simulato lo usa per distinguere le richieste nei test, così si può cambiare il testo delle istruzioni senza modificare il comportamento dei test.

Le scelte passano per una permutazione Fisher–Yates sul server dopo la validazione. Testo, chiave e spiegazione viaggiano insieme. Le risposte salvate usano ancora gli indici originali. I riferimenti espliciti alla posizione di una risposta invalidano la proposta. Le sequenze da riordinare conservano il loro algoritmo separato.

Il server verifica la compatibilità della domanda salvata prima di una correzione o di un chiarimento. Rilegge le preferenze dopo la correzione per scartare risultati in ritardo quando cambia la profondità. Gli approfondimenti richiesti in chat restano facoltativi.

## Formato 2

Il piano della generazione è definito in [generation-plan.ts](../lib/generation-plan.ts). Il modello di scrittura restituisce blocchi con riferimenti verificabili e un eventuale esempio aggiuntivo. Folio assegna identificatori, obiettivi e tempi prima di avviare il lavoro. Il limite di 540 secondi comprende le correzioni e la domanda nella lettura. Una parte può richiedere meno tempo. Un controllo per i soli concetti dura al massimo un minuto. La prova finale di collegamento riceve due brevi estratti nel proprio campo e deve citarli entrambi e indicare un criterio sulla relazione.

Il modello degli esercizi produce una sola lingua, con una variante breve per ciascun obiettivo. Folio valida formato, riferimenti, requisiti, chiave e compatibilità di ciascuna risposta. L'assenza di una variante facoltativa non impedisce di studiare. Sostituzioni e nuove varianti si generano solo su richiesta. Il sistema conserva le opzioni precedenti anche per una domanda ritirata. I dati della lezione incompleta vengono salvati come JSON con `pending: true` nella tabella esistente `contents`. Una nuova richiesta completa soltanto i punti mancanti. Una bozza resta invisibile al lettore finché sono presenti lacune obbligatorie.

La lingua della risposta scritta è una preferenza separata. Il server ricava il testo della scelta dai dati salvati prima di valutare la giustificazione. Rifiuta indici fuori intervallo e correzioni incomplete. Le lezioni bilingui esistenti conservano la seconda versione della domanda.

## Correzioni indipendenti

Le azioni `grade` e `english` condividono l'identificatore del tentativo. Il correttore linguistico riceve soltanto il testo inglese congelato. Una richiesta per una risposta italiana, una scelta priva di motivazione o un esercizio non più attivo viene rifiutata. Il server ricontrolla il consenso anche dopo la richiesta del catalogo, prima dell'invio dei dati. Le impostazioni aggiornano un ruolo alla volta. Un valore esplicito `null` rimuove la relativa preferenza.

Il processo ammette fino a sei richieste concorrenti. Al massimo quattro possono essere generazioni in background, anche quando si preparano corsi diversi. Le richieste interattive hanno precedenza in coda.

### Misure con provider locale simulato

Il 23 dicembre 2026 con Node 24.18.0, due parti di Network Security e due pagine leggibili, abbiamo misurato i byte UTF-8 del JSON di risposta e il tempo di preparazione e lettura dei due flussi simulati in parallelo. La mediana di 50 ripetizioni esclude la rete e la validazione applicativa. I confronti a parità di contenuti aggiungono alla versione italiana i campi `questionEn`, `contextEn` e `modelEn` generati sugli stessi esercizi scritti. Il vecchio simulatore del commit `05c27567` produceva solo cinque domande per parte e molti meno dati di verifica.

| Fixture degli esercizi | Byte | Mediana locale |
| --- | ---: | ---: |
| Simulatore precedente con il suo insieme di esercizi | 3.324 | 0,164 ms |
| Nuovo insieme bilingue senza riserve | 6.696 | 0,249 ms |
| Nuovo insieme in italiano senza riserve | 6.016 | 0,233 ms |
| Nuovo insieme in italiano con riserve | 7.222 | 0,246 ms |

Una sola lingua ha risparmiato 680 byte. Le due riserve ne hanno aggiunti 1.206. L'effetto netto è un aumento di 526 byte in questa prova.

Per una risposta inglese identica, la richiesta combinata precedente conteneva 2.485 byte di istruzioni e dati e produceva 416 byte di risposta. Le due richieste indipendenti sommate usano 3.395 e 405 byte rispettivamente. Abbiamo introdotto ritardi artificiali per verificare il tempo di disponibilità del giudizio nei due ordini di arrivo. La richiesta combinata con ritardo di 120 ms è terminata a 121,5 ms. Con ritardi di 40 ms per il giudizio e 120 ms per l'inglese, il giudizio era disponibile a 40,6 ms e la coppia a 120,1 ms. Invertendo i ritardi, entrambi erano disponibili a 121,0 ms. I valori delle richieste parallele sono mediane di cinque prove per ordine.

Questi dati descrivono il simulatore. Tempi di inferenza, token effettivi, impatto della scelta dei modelli e costi richiedono misure su un account autorizzato.
