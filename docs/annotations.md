# Evidenziazioni e note private

Seleziona un passaggio nella lezione, nel testo estratto o direttamente nel PDF. Scegli **Evidenzia**, un colore e, se vuoi, aggiungi un commento. Da tastiera, apri **Seleziona testo**, scegli un blocco e usa Maiusc con le frecce. Ogni colore ha un nome. Il browser ricorda l’ultimo colore se consente il salvataggio locale.

Apri **Annotazioni** nel corso o nella pagina per tornare alla frase, cambiare colore, modificare la nota o eliminarla. Per spostare una nota, seleziona la nuova frase e scegli **Evidenzia** e poi **Ricollega una nota esistente**. Le pagine senza testo consentono una nota di pagina. Il PDF originale resta disponibile. Quando i caratteri del PDF non corrispondono al testo estratto, seleziona il testo estratto.

Le note sono salvate nel campo facoltativo `course.annotations` nel documento SQLite del corso. Sono accessibili a chiunque abbia accesso alla libreria locale. Le note restano separate dalle trascrizioni nelle pagine e il salvataggio non invia richieste all’IA. Il controllo della revisione impedisce a una scheda con dati vecchi di sovrascrivere gli appunti aggiornati.

Ogni citazione conserva origine, pagina o blocco, versione del testo, estremi UTF-16 e contesto vicino. Se il passaggio cambia, la nota resta disponibile per il ricollegamento. Ricominciare il corso mantiene le note e i materiali. Le annotazioni delle lezioni rimosse si possono ricollegare ai nuovi testi. Eliminare il corso elimina anche i suoi appunti.

I colori nel testo usano CSS Custom Highlight. Con un browser privo di questa API, la lista delle citazioni e la selezione del passaggio rimangono disponibili. Il livello di testo di PDF.js segue il ridimensionamento e lo zoom insieme alla pagina.
