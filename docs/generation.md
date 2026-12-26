# Generazione dei moduli

All'accodamento Folio salva sul modulo la versione del formato, la lingua e l'ordine delle parti. Un tentativo successivo riutilizza queste impostazioni anche dopo un riavvio. Lo stesso contratto accompagna le parti salvate. I contenuti già presenti restano leggibili senza modificare gli indici delle risposte. Il processo locale gestisce fino a due moduli contemporaneamente per corso.

Ogni operazione inviata al modello ha un marcatore stabile tra parentesi quadre. Il provider simulato lo usa per distinguere le richieste nei test, così si può cambiare il testo delle istruzioni senza modificare il comportamento dei test.

Le scelte passano per una permutazione Fisher–Yates sul server dopo la validazione. Testo, chiave e spiegazione viaggiano insieme. Le risposte salvate usano ancora gli indici originali. I riferimenti espliciti alla posizione di una risposta invalidano la proposta. Le sequenze da riordinare conservano il loro algoritmo separato.

Il server verifica la compatibilità della domanda salvata prima di una correzione o di un chiarimento. Rilegge le preferenze dopo la correzione per scartare risultati in ritardo quando cambia la profondità. Gli approfondimenti richiesti in chat restano facoltativi.

## Una lezione, una o più sessioni

Folio chiede al modello di ricostruire le lezioni a partire da numerazione, file, titoli e continuità del materiale. Lo scopo è trattare insieme le varianti di un argomento e arrivare ai casi applicativi. Ogni parte mantiene fino a quattro obiettivi verificabili. Il generatore accoppia due nuove proposte consecutive da una parte della stessa lezione prima di pianificare gli esercizi. Se il contenuto richiede più tempo, la stessa lezione prosegue in un altro modulo. Un modulo breve può avere una sola parte.

Il server controlla per ogni obiettivo la presenza di una spiegazione o definizione collegata a una fonte. Un obiettivo applicativo richiede anche un esempio nei blocchi essenziali, disponibile anche nei 90 minuti. L'esempio aggiuntivo della sessione da 50 minuti da solo non basta. Ogni obiettivo richiede una prova di base. Questi controlli strutturali non possono valutare da soli la completezza didattica dei testi.

Le pagine escluse con motivazione restano consultabili. Quelle prive sia di obiettivo sia di motivazione hanno un avviso dedicato. **Integra pagine mancanti** trasmette, su richiesta e con consenso, solo le pagine ammissibili da recuperare e l'indice esistente. Mantiene i moduli già pronti. Un'aggiunta a una lezione identificata in modo univoco viene inserita accanto ai suoi moduli. L'indice si può correggere in **Percorso → Modifica** con **Unisci alla lezione precedente** oppure cambiando il nome della lezione. Un salvataggio da una scheda con elenco obsoleto viene rifiutato.

Il campo facoltativo `lecture` accompagna i moduli e gli obiettivi approvati. [Il raggruppamento locale](../lib/lectures.ts) usa i titoli delle lezioni, oppure, per i percorsi precedenti, indizi nei nomi dei file numerati e nei titoli contigui. Riunisce le sezioni dell'indice senza modificare gli identificatori di obiettivi, parti o risposte. Le sessioni salvate conservano il proprio piano.

## Figure dai PDF

Per ogni parte Folio può inviare al modello fino a 14 immagini delle pagine citate dagli obiettivi, dando precedenza a quelle segnalate durante l’estrazione. PDF.js disegna la pagina intera, compresi i diagrammi vettoriali. Se il modello rifiuta le immagini, Folio riprova la richiesta con il solo testo.

Quando una figura aiuta a capire il passaggio, il modello indica la pagina, il riquadro, il titolo e la didascalia. Il blocco `figure` può citare una sola pagina, che deve appartenere all’obiettivo ed essere stata inviata come immagine. Le coordinate `[sinistra, alto, destra, basso]` vanno da 0 a 1000 a partire dall’angolo superiore sinistro. Il lettore ritaglia l’immagine salvata localmente. Puoi aprire la pagina originale per controllare i dettagli o il contesto del ritaglio.

Con **Solo concetti** ogni obiettivo può avere una figura con una didascalia di massimo 180 caratteri. Se abbassi il livello dopo la generazione, le figure della lezione più dettagliata restano consultabili come approfondimenti facoltativi.

La spiegazione resta autonoma e le domande non dipendono dalla figura. Se l’anteprima non è disponibile, restano il titolo e la didascalia. I controlli verificano i riferimenti e i limiti del riquadro. La scelta del ritaglio e la sua interpretazione dipendono dal modello.

## Formato 4

Ogni capitolo del percorso corrisponde a un modulo. Nella prima parte, dopo la spiegazione di un argomento, compare una sola **Domanda lampo** senza quesiti successivi. La seconda parte prosegue la lettura senza altre interruzioni. Anche i moduli con quattro obiettivi e quelli con **Solo concetti** includono la domanda.

Ogni parte ha un **Test di 10 domande** obbligatorio negli esercizi. Cinque domande richiedono una sola risposta e cinque richiedono tutte le opzioni corrette. Folio controlla le chiavi e la progressione prima del salvataggio. Con **Solo concetti** il test dura al massimo quattro minuti e riguarda solo lo scopo e il riconoscimento di esempi. La consegna vale un esercizio e mostra il punteggio su dieci.

Dopo la correzione, ogni risposta errata o parziale ha una spiegazione sotto la domanda. Nei quiz a scelta trovi la lettera, il testo e il motivo di ogni opzione corretta. La spiegazione comune a più quesiti compare una sola volta accanto al punteggio. **Vai al primo errore** ti riporta al primo quesito da rivedere. **Riprova** nasconde le correzioni fino alla nuova consegna.

Per **Scelta con motivazione** puoi aprire **Mostra la soluzione** per leggere anche un esempio di motivazione. Le nuove risposte di riferimento hanno una frase di massimo 20 parole e 160 caratteri. I criteri restano disponibili per la valutazione. Per i vecchi esercizi Folio mostra la prima frase o, se più breve, il motivo associato alla scelta corretta.

I moduli già pronti conservano il formato originale. In **Percorso** puoi scegliere **Aggiungi test da 10 domande** per integrare gli esercizi. Folio richiede solo i nuovi quesiti, conserva le spiegazioni e gli indici delle annotazioni e sostituisce le verifiche nella lettura senza cancellare le risposte storiche. Le nuove attività contano per il completamento e si aggiungono al tempo stimato per gli esercizi precedenti.

## Formato 3

Nel formato 3 ogni esercizio a scelta multipla ha 3, 4 o 5 quesiti secondo il tempo assegnato. La prima domanda mantiene i campi originali. Le altre sono in `followUps` e le selezioni in `moreSelected`. L'applicazione impone l'ordine degli stadi dal riconoscimento al confronto e all'applicazione. I gruppi più lunghi richiedono anche distinzione, deduzione o trasferimento a uno scenario diverso. L'ambito d'esame continua a valere per ogni alternativa. Per i soli concetti si resta sul riconoscimento di esempi. La pratica di ogni parte e gli esercizi scelti per il ripasso seguono livelli di difficoltà crescenti, mantenendo la priorità fra pari livello.

Serve una selezione per ogni quesito. Il risultato è corretto solo se tutte le selezioni corrispondono alle rispettive chiavi, parziale se almeno una risposta è corretta o parzialmente corretta e le altre non lo sono, errato negli altri casi. Folio salva un solo tentativo, mostra il dettaglio per quesito e assegna un solo avanzamento. I singoli quesiti non costituiscono verifiche di ritenzione indipendenti. **Interrogami su questo** prepara un gruppo di tre. **Già ripassato?** usa il primo quesito autonomo della riserva con lo stesso identificatore. La scelta con breve giustificazione resta un esercizio scritto distinto.

Le domande del gruppo si preparano nella stessa chiamata. Il JSON cresce con il numero delle alternative. Le misure del formato 2 riportate sotto sono storiche. I tempi di risposta e la difficoltà effettiva dei nuovi gruppi vanno misurati nel pilota. Le nuove proprietà sono facoltative nei dati di archivio e non richiedono migrazioni SQL.

## Regole conservate dal formato 2

Il piano della generazione è definito in [generation-plan.ts](../lib/generation-plan.ts). Il modello di scrittura restituisce blocchi con riferimenti verificabili e un eventuale esempio aggiuntivo. Folio assegna identificatori, obiettivi e tempi prima di avviare il lavoro. Il limite di 540 secondi comprende le correzioni e la domanda nella lettura. Una parte può richiedere meno tempo. Un controllo per i soli concetti dura al massimo un minuto. La prova finale di collegamento riceve due brevi estratti nel proprio campo e deve citarli entrambi e indicare un criterio sulla relazione.

Il modello degli esercizi produce una sola lingua, con una variante breve per ciascun obiettivo. Folio valida formato, riferimenti, requisiti, chiave e compatibilità di ciascuna risposta. L'assenza di una variante facoltativa non impedisce di studiare. Sostituzioni e nuove varianti si generano solo su richiesta. Il sistema conserva le opzioni precedenti anche per una domanda ritirata. I dati della lezione incompleta vengono salvati come JSON con `pending: true` nella tabella esistente `contents`. Una nuova richiesta completa soltanto i punti mancanti. Una bozza resta invisibile al lettore finché sono presenti lacune obbligatorie.

La lingua della risposta scritta è una preferenza separata. Il server ricava il testo della scelta dai dati salvati prima di valutare la giustificazione. Rifiuta indici fuori intervallo e correzioni incomplete. Le lezioni bilingui esistenti conservano la seconda versione della domanda.

Quando un esercizio viene scartato, la seconda richiesta riporta nel campo `rejected` i motivi dello scarto. Gli stessi motivi compaiono nel log del servizio, senza testo del corso né risposte. Il campo `knowledge` ammette 1500 caratteri, perché un test da dieci domande elenca i requisiti di ciascuna. L'etichetta `codes` riguarda i numeri di norme e standard. Se il modello la usa per un numero di protocollo, l'esercizio resta valido, a meno che lo studente abbia escluso i codici.

## Correzioni indipendenti

Le azioni `grade` e `english` condividono l'identificatore del tentativo. Il correttore linguistico riceve soltanto il testo inglese congelato. Una richiesta per una risposta italiana, una scelta priva di motivazione o un esercizio non più attivo viene rifiutata. Il server ricontrolla il consenso anche dopo la richiesta del catalogo, prima dell'invio dei dati. Le impostazioni aggiornano un ruolo alla volta. Un valore esplicito `null` rimuove la relativa preferenza.

Il revisore di inglese propone fino a quattro correzioni puntuali, ciascuna con una breve spiegazione in italiano. Folio accetta solo citazioni univoche della risposta e scarta quelle sovrapposte, le variazioni di sola forma, le modifiche ai numeri e le riscritture che coinvolgono più di quattro parole consecutive. La versione corretta si ottiene applicando al testo originale le sole modifiche mostrate. Lo stesso filtro si applica alla lettura dello storico senza modificare i tentativi già salvati.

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

## Pilota nei ripassi

Le nuove code di ripasso ordinario attivano `Place.optionsPilot`. Su circa una scelta multipla ogni cinque, Folio invita a formulare mentalmente la risposta prima di premere **Mostra opzioni**. L'assegnazione dipende dagli identificatori della sessione e della domanda. La riapertura di una sessione conserva la stessa assegnazione e le alternative già mostrate. Restano esclusi lo studio, le domande lampo, le verifiche rapide, le motivazioni scritte e i ripassi iniziati prima del pilota.

Il pulsante non registra una risposta né modifica il calendario. Alla prima consegna, `Attempt.choiceDisplay` vale `recall-first` per il gruppo con invito al richiamo e `immediate` per il confronto. Nel primo gruppo `beforeOptions` indica i secondi attivi dall'ultimo ingresso nel passaggio alla rivelazione, anche quando sono zero. Il tempo è già compreso nell'attività. I nuovi tentativi sulla stessa domanda non ricevono un'altra assegnazione. Confrontare conteggi e risultati a distanza per argomento, abilità e assistenza simili. Il clic non dimostra che lo studente abbia ricordato la risposta.

Senza account abilitato o senza consenso del corso, le risposte scritte si possono salvare localmente. La parte scritta resta senza voto e non parte alcuna richiesta di correzione. Una scelta errata nella domanda con motivazione resta valutabile localmente.

## Integrità della richiesta

Prima e dopo l’invio si ricontrollano l’autorizzazione originale e i dati necessari all’operazione. Alcuni esempi sono la disponibilità dell’esercizio per la correzione, la revisione della profondità e le pagine del modulo in generazione. La revoca seguita da una nuova autorizzazione non riattiva le richieste precedenti. Una copia dello stesso esame con identificativo o impronta corrispondente resta esclusa. Le pagine e le domande con testo identico dopo normalizzazione sono escluse anche se l’impronta del file è diversa.

Il salvataggio del tempo attivo usa i singoli passaggi, inclusi i controlli durante la lettura. Le durate di 50 e 90 minuti sono indicative. Il cronometro registra il tempo di studio per le statistiche e lascia a te la scelta di quando proseguire, fare una pausa o terminare la lezione. Quando completi la parte A puoi premere subito **Inizia la parte B**, fare una pausa facoltativa di dieci minuti o studiare B in un’altra sessione. Una bozza della parte A rimasta senza invio è recuperabile anche dopo aver chiuso la parte B.
