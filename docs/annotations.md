# Evidenziazioni e note private

Seleziona un passaggio nella lezione, nel testo estratto o direttamente nel PDF. Scegli **Evidenzia**, un colore e, se vuoi, aggiungi un commento. Da tastiera, apri **Seleziona testo**, scegli un blocco e usa Maiusc con le frecce. Ogni colore ha un nome. Il browser ricorda l’ultimo colore se consente il salvataggio locale.

Apri **Annotazioni** nel corso o nella pagina per tornare alla frase, cambiare colore, modificare la nota o eliminarla. Per spostare una nota, seleziona la nuova frase e scegli **Evidenzia** e poi **Ricollega una nota esistente**.

Su una scansione senza testo, scegli **Nota di pagina**. Per riaprire la scansione, usa **Vai alla pagina** nell’elenco delle annotazioni del corso. Il PDF originale resta disponibile. Quando i caratteri del PDF non corrispondono al testo estratto, seleziona il testo estratto.

Le note sono salvate nel campo facoltativo `course.annotations` nel documento SQLite del corso. Sono accessibili a chiunque abbia accesso alla libreria locale. Le note restano separate dalle trascrizioni nelle pagine e il salvataggio non invia richieste all’IA. Il controllo della revisione impedisce a una scheda con dati vecchi di sovrascrivere gli appunti aggiornati.

Ogni citazione conserva origine, pagina o blocco, versione del testo, estremi UTF-16 e contesto vicino. Se il passaggio cambia, la nota resta disponibile per il ricollegamento. Ricominciare il corso mantiene le note e i materiali. Le annotazioni delle lezioni rimosse si possono ricollegare ai nuovi testi. Eliminare il corso elimina anche i suoi appunti.

I colori nel testo usano CSS Custom Highlight. Con un browser privo di questa API, la lista delle citazioni e la selezione del passaggio rimangono disponibili. Il livello di testo di PDF.js segue il ridimensionamento e lo zoom insieme alla pagina.

## Chiedi sul passaggio

Con il corso autorizzato in **Percorso**, seleziona il testo e apri **Chiedi**. Controlla la citazione, poi fai una domanda, chiedi una spiegazione più semplice o un esempio. Il modello si sceglie in **Impostazioni IA**. Il collegamento alla fonte riapre la pagina consultata.

Puoi fare anche domande generali, sia qui sia nella chat dopo la correzione di un esercizio. Quando un dettaglio manca nel materiale, il tutor può usare le proprie conoscenze e segnala quali informazioni aggiunge. La **Pagina consultata** indica il contesto inviato al tutor e può non contenere questi approfondimenti.

Il server ricostruisce il passaggio dal corso attivo. Accetta dispense, soluzioni e programma, esclude gli esami tenuti da parte e ricontrolla l’autorizzazione prima dell’invio. Una pagina lunga viene limitata a 6.000 caratteri attorno alla selezione. Per una lezione viene usato il blocco e, se presente, una sua pagina verificata. Se la vecchia lezione non indica una fonte esatta, si può aggiungere una pagina della parte, identificata come tale.

Se hai impostato la profondità di un obiettivo e il blocco ha riferimenti verificati per quell’obiettivo, il tutor riceve la profondità, i requisiti e le esclusioni correnti con la revisione. I dettagli esclusi restano facoltativi. Se la profondità cambia mentre fai una domanda, Folio ti chiede di ripetere la selezione.

La conversazione rimane aperta fino alla chiusura del dialogo. Per le domande successive Folio invia al massimo quattro scambi precedenti dello stesso dialogo. Non include le note, le risposte degli esercizi o le griglie di correzione. Quando un esercizio è ancora da risolvere, chiede soltanto un indizio e registra l’assistenza sulla domanda interessata.

## Interrogami su questo · sperimentale

Da **Chiedi**, apri **Interrogami su questo** e seleziona l’argomento guidato collegato alla pagina. Per una vecchia lezione scegli prima una pagina. Per generare una domanda servono il modulo pronto e un esercizio in corso già risolto o concluso.

**Proponi una domanda** genera un esercizio da un minuto nella lingua del modulo. Con un’unica richiesta, il modello della selezione prepara tre quesiti a scelta multipla di difficoltà crescente. Prima riconosci l’idea, poi confronti alternative plausibili e infine applichi il concetto a un esempio diverso. L’anteprima mostra tutti i quesiti e le opzioni, senza soluzioni. Folio controlla pagina, consenso e profondità prima della generazione e all’approvazione. La proposta in attesa resta in memoria al massimo dieci minuti e scade se ne viene creata un’altra per il corso.

**Scarta** revoca l’approvazione anche nelle altre schede che mostrano la stessa proposta. Scartare non richiede l’IA. Se scegli di nuovo **Proponi una domanda**, Folio richiede una nuova variante.

Solo **Approva per il ripasso** salva l’esercizio. Nel ripasso ordinario rispondi ai tre quesiti con un’unica consegna e ricevi un’unica valutazione. Nella verifica rapida **Già ripassato?** può comparire solo il primo quesito. Entrambi i formati usano lo stesso identificatore e l’anteprima conta come esposizione nel calcolo della ritenzione. La generazione e il salvataggio non danno credito, non completano la lezione e non cambiano la prossima scadenza.
