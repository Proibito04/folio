# Generazione dei moduli

All'accodamento Folio salva sul modulo la versione del formato, la lingua e l'ordine delle parti. Un tentativo successivo riutilizza queste impostazioni anche dopo un riavvio. Lo stesso contratto accompagna le parti salvate. I contenuti già presenti restano leggibili senza modificare gli indici delle risposte. Il processo locale gestisce fino a due moduli contemporaneamente per corso.

Ogni operazione inviata al modello ha un marcatore stabile tra parentesi quadre. Il provider simulato lo usa per distinguere le richieste nei test, così si può cambiare il testo delle istruzioni senza modificare il comportamento dei test.

Le scelte passano per una permutazione Fisher–Yates sul server dopo la validazione. Testo, chiave e spiegazione viaggiano insieme. Le risposte salvate usano ancora gli indici originali. I riferimenti espliciti alla posizione di una risposta invalidano la proposta. Le sequenze da riordinare conservano il loro algoritmo separato.

Il server verifica la compatibilità della domanda salvata prima di una correzione o di un chiarimento. Rilegge le preferenze dopo la correzione per scartare risultati in ritardo quando cambia la profondità. Gli approfondimenti richiesti in chat restano facoltativi.

## Formato 2

Il piano della generazione è definito in [generation-plan.ts](../lib/generation-plan.ts). Il modello di scrittura restituisce blocchi con riferimenti verificabili e un eventuale esempio aggiuntivo. Folio assegna identificatori, obiettivi e tempi prima di avviare il lavoro. Il limite di 540 secondi comprende le correzioni e la domanda nella lettura. Una parte può richiedere meno tempo. Un controllo per i soli concetti dura al massimo un minuto. La prova finale di collegamento riceve due brevi estratti nel proprio campo e deve citarli entrambi e indicare un criterio sulla relazione.

Il modello degli esercizi produce una sola lingua, con una variante breve per ciascun obiettivo. Folio valida formato, riferimenti, requisiti, chiave e compatibilità di ciascuna risposta. L'assenza di una variante facoltativa non impedisce di studiare. Sostituzioni e nuove varianti si generano solo su richiesta. Il sistema conserva le opzioni precedenti anche per una domanda ritirata. I dati della lezione incompleta vengono salvati come JSON con `pending: true` nella tabella esistente `contents`. Una nuova richiesta completa soltanto i punti mancanti. Una bozza resta invisibile al lettore finché sono presenti lacune obbligatorie.

La lingua della risposta scritta è una preferenza separata. Il server ricava il testo della scelta dai dati salvati prima di valutare la giustificazione. Rifiuta indici fuori intervallo e correzioni incomplete. Le lezioni bilingui esistenti conservano la seconda versione della domanda.
