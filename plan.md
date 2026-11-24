<!-- @format -->

So User uploads Document in Given box saying"Upload doc to talk with it."

Then basically i am honestly saying i have no idea how do take that file as input particulary pdf or doc file, because i have never done so you have to teach me for general purpose also in future also what all kind of i need in prod level also

then once we have file we sedn it to backend

Now as we did in V1, we extrcat the etxt from file and send it for embeddings and , yes this time we are doing everything in real environment so as we decided we will use dabase and vector libraries and all . i don't remeber all but you do teach me and if needed give me excercise in betwen or test m,e at every phase and then let me do on my own , jusrt make me handle this effortlessely, so we get text and break it into chunk adn then sedn it to embeddings, we get it back and this time we need to save it to db, and then in vector Store may be, then ame with que we get from Frontend and se get embveddings and then cosinesilimlairt and gfind top chink sand then compoare with them and make full context and send it t prompt and get res, send it to fronednd and front end shows it

PS C:\Users\Purvish\Desktop\Rag_V2\backend> curl.exe -F "file=@planets.txt" http://localhost:3000/upload-file
{"message":"Document stored","chunks":4,"file":"planets.txt"}
PS C:\Users\Purvish\Desktop\Rag_V2\backend> curl.exe -X POST http://localhost:3000/upload-file
{"error":"Please choose a file"}
PS C:\Users\Purvish\Desktop\Rag_V2\backend>
