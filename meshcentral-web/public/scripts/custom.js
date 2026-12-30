/*
 * Presse-papiers et envoi de fichiers simplifiés pour MeshCentral 1.3.x.
 *
 * Bureau  : Ctrl+V envoie le texte local puis colle à distance ; Ctrl+C ramène le texte distant.
 *           Coller ou déposer des fichiers les colle dans la fenêtre distante active (dossier ouvert),
 *           ou à défaut les envoie sur le Bureau distant, sans quitter l'écran. Le plein écran ressemble à celui du Bureau à distance de Windows.
 * Dossiers: Ctrl+V et glisser-déposer envoient fichiers et dossiers dans le dossier ouvert.
 *
 * Aucune nouvelle commande : seuls les messages déjà utilisés par MeshCentral sont envoyés
 * (setclip, getclip, ls, mkdir, mkfile, upload, zip, rm, runcommands). Le serveur contrôle les droits comme avant.
 * Ce fichier est chargé dans <head>, avant le script de la page : il enveloppe ses fonctions
 * à DOMContentLoaded, donc avant startup().
 */
(function () {
    'use strict';

    var ACK_TIMEOUT = 6000;                    // Attente maximale de la confirmation de l'agent
    var COPY_DELAYS = [300, 900, 1800];        // Lectures successives après Ctrl+C

    document.addEventListener('DOMContentLoaded', function () {
        var needed = ['onMessage', 'p13gotFiles', 'p13gotUploadData', 'p13fileDragDrop', 'p11fileDragDrop', 'p13uploadFileContinue', 'p13folderup', 'GetNodeRights', 'isWindowsNode', 'go', 'connectFiles'];
        for (var i = 0; i < needed.length; i++) { if (typeof window[needed[i]] != 'function') return; } // Autre page ou version incompatible : ne rien changer
        install();
    });

    function install() {
        // Habillage de l'interface classique uniquement (voir styles/custom.css)
        if (!document.querySelector('link[href*="style-bootstrap"]')) { document.documentElement.classList.add('mcx-classic'); }

        // ---------------------------------------------------------------- Bandeau
        var bar = document.createElement('div'), barTimer = null;
        bar.id = 'mcxBar';
        bar.setAttribute('role', 'status');
        document.body.appendChild(bar);

        function hideBar() { clearTimeout(barTimer); bar.className = ''; bar.textContent = ''; }
        function notice(text, buttons, sticky) {
            hideBar();
            var span = document.createElement('span');
            span.textContent = text;
            bar.appendChild(span);
            (buttons || []).forEach(function (b) {
                var e = document.createElement('button');
                e.type = 'button'; e.textContent = b[0];
                e.addEventListener('click', function () { hideBar(); b[1](); });
                bar.appendChild(e);
            });
            bar.className = 'mcxShow';
            if (!sticky) { barTimer = setTimeout(hideBar, 7000); }
        }
        function noop() { }

        // ---------------------------------------------------------------- Bureau : droits
        // Mêmes conditions que l'interface d'origine : contrôle à distance, ni lecture seule, ni saisie limitée.
        function deskReady() {
            if (window.xxdialogMode || (window.xxcurrentView != 11) || !window.currentNode) return false;
            var d = window.desktop, c = document.getElementById('DeskControl');
            if (!d || (d.State != 3) || (d.contype != 1) || !d.m || !d.m.SendKeyMsgKC || !d.m.pressedKeys || !c || !c.checked) return false;
            var a = currentNode.agent, r = GetNodeRights(currentNode);
            if (!a || [11, 14, 16, 29].indexOf(a.id) >= 0) return false; // Presse-papiers non pris en charge (macOS, Android)
            if ((features2 & 0x2000) != 0) return false;
            return (r == 0xFFFFFFFF) || (((r & 8) != 0) && ((r & 256) == 0) && ((r & 4096) == 0));
        }
        function canSet() { return (features2 & 0x1000) == 0; }
        function canGet() { return (features2 & 0x0800) == 0; }

        // ---------------------------------------------------------------- Bureau : texte
        var localFresh = true;   // Le presse-papiers local a pu changer depuis la dernière synchronisation
        var lastSync = null;     // { node, text } : dernier texte commun aux deux machines
        var pending = null;      // Collage en attente de confirmation : { node, timer, queue }
        var pasteFallback = null;
        var copy = null;         // Lecture en cours après Ctrl+C

        window.addEventListener('focus', function () { localFresh = true; });
        document.addEventListener('copy', function () { localFresh = true; });
        document.addEventListener('cut', function () { localFresh = true; });

        function sendRemoteV() {
            var m = desktop.m, held = m.pressedKeys.indexOf(17) >= 0;
            if (!held) { m.SendKeyMsgKC(m.KeyAction.DOWN, 17); }
            m.SendKeyMsgKC(m.KeyAction.DOWN, 86);
            m.SendKeyMsgKC(m.KeyAction.UP, 86);
            if (!held) { m.SendKeyMsgKC(m.KeyAction.UP, 17); }
        }

        function pasteText(text) {
            var known = lastSync && (lastSync.node == currentNode._id) && (lastSync.text === text);
            if (!localFresh || known) { localFresh = false; sendRemoteV(); return; }
            pending = { node: currentNode._id, text: text, queue: [], timer: setTimeout(function () { endPaste(false); }, ACK_TIMEOUT) };
            window.deskLastClipboardSent = text; // Évite un second envoi par le mode automatique
            meshserver.send({ action: 'msg', type: 'setclip', nodeid: currentNode._id, data: text });
        }

        function endPaste(ok) {
            var p = pending;
            if (!p) return;
            clearTimeout(p.timer);
            pending = null;
            if (!window.desktop || (desktop.State != 3) || !window.currentNode || (currentNode._id != p.node)) return;
            if (!ok) {
                if (desktop.m.handleReleaseKeys) { desktop.m.handleReleaseKeys(); }
                notice("Collage annulé : la machine distante n'a pas confirmé la réception du texte. Réessaie.");
                return;
            }
            lastSync = { node: p.node, text: p.text };
            localFresh = false;
            sendRemoteV();
            // Rejoue dans l'ordre les touches tapées pendant l'attente
            p.queue.forEach(function (k) {
                if (k.type == 'keydown') { desktop.m.xxKeyDown(k); } else if (k.type == 'keyup') { desktop.m.xxKeyUp(k); } else { desktop.m.xxKeyPress(k); }
            });
        }

        function onKey(e) {
            if (!deskReady()) return;
            var key = (typeof e.key == 'string') ? e.key.toLowerCase() : '';
            var chord = e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;

            if (pending) {
                // Les touches ne doivent pas arriver avant le texte collé
                pending.queue.push({ type: e.type, key: e.key, code: e.code, keyCode: e.keyCode, which: e.which, location: e.location, timeStamp: e.timeStamp, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey });
                e.stopImmediatePropagation();
                if (e.ctrlKey || e.altKey || (key.length != 1) || (e.type != 'keydown')) { e.preventDefault(); }
                return;
            }
            if (chord && (key == 'v') && canSet()) {
                // Laisse le navigateur produire l'événement "paste" : aucune autorisation n'est alors nécessaire
                e.stopImmediatePropagation();
                if (e.type == 'keydown') {
                    if (e.repeat) { e.preventDefault(); return; }
                    clearTimeout(pasteFallback);
                    pasteFallback = setTimeout(function () { pasteFallback = null; if (deskReady() && !pending) { sendRemoteV(); } }, 400);
                }
                return;
            }
            if (chord && ((key == 'c') || (key == 'x')) && (e.type == 'keydown') && !e.repeat) {
                localFresh = false; // La copie distante devient la plus récente
                if (canGet()) { startCopy(); }
            }
        }
        ['keydown', 'keyup', 'keypress'].forEach(function (t) { window.addEventListener(t, onKey, true); });

        function startCopy() {
            stopCopy();
            var c = copy = { node: currentNode._id, tag: 'mcx' + Date.now(), before: (lastSync && (lastSync.node == currentNode._id)) ? lastSync.text : null, last: null, timers: [] };
            COPY_DELAYS.forEach(function (d) {
                c.timers.push(setTimeout(function () { meshserver.send({ action: 'msg', type: 'getclip', nodeid: c.node, tag: c.tag }); }, d));
            });
            c.timers.push(setTimeout(function () { if (copy === c) { finishCopy(c); } }, COPY_DELAYS[COPY_DELAYS.length - 1] + 1500));
        }
        function stopCopy() { if (copy) { copy.timers.forEach(clearTimeout); copy = null; } }
        function finishCopy(c) {
            stopCopy();
            if ((c.last == null) || !window.currentNode || (currentNode._id != c.node)) return;
            lastSync = { node: c.node, text: c.last };
            window.deskLastClipboardReceived = window.deskLastClipboardSent = c.last;
            writeLocal(c.last);
        }
        function writeLocal(text) {
            var retry = function () { notice("Le navigateur demande un clic pour copier le texte distant.", [["Copier", function () { writeLocal(text); }]]); };
            if (!navigator.clipboard || !navigator.clipboard.writeText) { notice("Copie impossible : le navigateur exige une page HTTPS."); return; }
            navigator.clipboard.writeText(text).then(noop, retry);
        }

        var baseOnMessage = window.onMessage;
        window.onMessage = function (server, message) {
            if (message && ((message.action == 'msg') && (message.type === 'runcommands') || (message.action == 'runcommands')) && (typeof message.responseid == 'string') && message.responseid.startsWith('mcx')) {
                if (runWaiting[message.responseid]) { runWaiting[message.responseid](message.result); }
                return;
            }
            if (message && (message.action == 'msg')) {
                if ((message.type === 'setclip') && pending && (message.nodeid == pending.node)) { endPaste(message.success !== false); }
                if ((message.type === 'getclip') && (typeof message.tag == 'string') && message.tag.startsWith('mcx')) {
                    if (copy && (message.tag == copy.tag) && (message.nodeid == copy.node) && (typeof message.data == 'string')) {
                        copy.last = message.data;
                        if (message.data !== copy.before) { finishCopy(copy); } // Nouveau contenu : inutile de relire
                    }
                    return;
                }
            }
            return baseOnMessage.apply(this, arguments);
        };

        // ---------------------------------------------------------------- Lecture des fichiers et dossiers locaux
        // À appeler pendant l'événement : le navigateur vide dataTransfer juste après.
        function grab(dt) {
            var roots = [], items = dt.items || [];
            for (var i = 0; i < items.length; i++) {
                if (items[i].kind != 'file') continue;
                var entry = items[i].webkitGetAsEntry ? items[i].webkitGetAsEntry() : null, file = items[i].getAsFile();
                if (entry && entry.isDirectory) { roots.push({ entry: entry }); } else if (file) { roots.push({ file: file }); }
            }
            if (roots.length == 0) { for (var j = 0; j < dt.files.length; j++) { roots.push({ file: dt.files[j] }); } }
            return roots;
        }
        function hasFiles(dt) { return (dt != null) && (dt.files != null) && (dt.files.length > 0); }

        // Résultat : { dirs: ['a', 'a/b'], files: [{ path: 'a/b/c.txt', file: File }] }, parents avant enfants
        async function expand(roots) {
            var out = { dirs: [], files: [] };
            async function walk(dir, path) {
                out.dirs.push(path);
                var reader = dir.createReader(), batch;
                do { // readEntries renvoie au plus 100 éléments par appel
                    batch = await new Promise(function (ok, ko) { reader.readEntries(ok, ko); });
                    for (var i = 0; i < batch.length; i++) {
                        var e = batch[i], p = path + '/' + e.name;
                        if (e.isDirectory) { await walk(e, p); } else { out.files.push({ path: p, file: await new Promise(function (ok, ko) { e.file(ok, ko); }) }); }
                    }
                } while (batch.length > 0);
            }
            for (var i = 0; i < roots.length; i++) {
                if (roots[i].entry) { await walk(roots[i].entry, roots[i].entry.name); } else { out.files.push({ path: roots[i].file.name, file: roots[i].file }); }
            }
            return out;
        }

        // ---------------------------------------------------------------- Onglet Dossiers : envoi
        var lsWaiting = {}, lsCount = 0, busy = false, staged = null;

        function remoteList(path) {
            return new Promise(function (ok, ko) {
                var id = 'mcx' + (++lsCount), timer = setTimeout(function () { delete lsWaiting[id]; ko(new Error("la machine distante ne répond pas")); }, 15000);
                lsWaiting[id] = function (dir) { clearTimeout(timer); delete lsWaiting[id]; ok(dir); };
                files.sendText({ action: 'ls', reqid: id, path: path });
            });
        }
        var baseGotFiles = window.p13gotFiles;
        window.p13gotFiles = function (data) {
            if ((typeof data == 'string') && (data.charCodeAt(0) == 123) && (data.indexOf('"mcx') >= 0)) {
                var msg = null;
                try { msg = JSON.parse(decode_utf8(data)); } catch (ex) { try { msg = JSON.parse(data); } catch (ex2) { } }
                if (msg && (typeof msg.reqid == 'string') && msg.reqid.startsWith('mcx')) { if (lsWaiting[msg.reqid]) { lsWaiting[msg.reqid](msg.dir); } return; }
            }
            var zipDone = zipJob && (typeof data == 'string') && (data.length < 100) && (data.indexOf('"refresh"') > 0);
            var result = baseGotFiles.apply(this, arguments);
            // Interface moderne 1.3.1 : la fenêtre de compression ne se referme pas seule
            if (zipDone) { if (typeof window.hideModal == 'function') { hideModal(); } zipFinished(); }
            return result;
        };
        var baseGotUpload = window.p13gotUploadData;
        window.p13gotUploadData = function (cmd) {
            var current = window.uploadFile, f = current && current.xfiles[current.xfilePtr];
            var failed = (cmd.action == 'uploaderror') && current && (parseInt(current.xfilePtr) == parseInt(cmd.reqid));
            baseGotUpload.apply(this, arguments);
            if (failed) { notice("Envoi interrompu : écriture refusée pour « " + (f ? f.name : '?') + " » (droits, disque plein ou fichier ouvert).", [["Fermer", noop]], true); }
        };

        function filesProblem() {
            if (!window.files || (files.State != 3) || (window.p13filetree == null)) return "Connecte-toi d'abord à l'onglet Dossiers.";
            var b = document.getElementById('p13UploadButton');
            if (!b || b.disabled) return "Ouvre d'abord un dossier de destination.";
            if (busy || window.uploadFile) return "Un envoi est déjà en cours.";
            return null;
        }

        // Compare avec le contenu distant : dossiers à créer, fichiers qui seraient remplacés, conflits de nom
        async function compare(set, rootDir, list, win) {
            var norm = function (n) { return win ? n.toLowerCase() : n; };
            var listing = { '': rootDir }, missing = [], over = 0, clash = null;
            for (var i = 0; i < set.dirs.length; i++) {
                var d = set.dirs[i], parent = d.substring(0, Math.max(0, d.lastIndexOf('/'))), name = d.substring(d.lastIndexOf('/') + 1);
                var found = listing[parent].filter(function (x) { return norm(x.n) == norm(name); })[0];
                if (found && (found.t == 3)) return { problem: "Envoi annulé : un fichier nommé « " + d + " » existe déjà à la place du dossier." };
                if (found) {
                    listing[d] = await list(d);
                    if (listing[d] == null) return { problem: "Envoi annulé : accès refusé au dossier « " + d + " »." };
                } else { missing.push(d); listing[d] = []; }
            }
            set.files.forEach(function (f) {
                var k = f.path.lastIndexOf('/'), dir = listing[f.path.substring(0, Math.max(0, k))], n = norm(f.path.substring(k + 1));
                dir.forEach(function (x) { if (norm(x.n) == n) { if (x.t == 3) { over++; } else { clash = f.path; } } });
            });
            if (clash) return { problem: "Envoi annulé : un dossier nommé « " + clash + " » existe déjà à la place du fichier." };
            return { missing: missing, over: over };
        }
        function askReplace(over) {
            if (over == 0) return Promise.resolve(true);
            return new Promise(function (r) {
                notice(((over == 1) ? "1 fichier existant sera remplacé." : over + " fichiers existants seront remplacés.") + " Continuer ?", [["Remplacer", function () { r(true); }], ["Annuler", function () { r(false); }]], true);
            });
        }

        async function sendRoots(roots) {
            var problem = filesProblem();
            if (problem) { notice(problem); return false; }
            busy = true;
            try {
                var tunnel = files, base = p13filetreelocation.join('/'), win = isWindowsNode(currentNode);
                var moved = function () { return (window.files !== tunnel) || (p13filetreelocation.join('/') != base) || !!window.xxdialogMode; };
                notice("Analyse des fichiers…", null, true);
                var set = await expand(roots);
                if (set.dirs.length + set.files.length == 0) { notice("Rien à envoyer."); return false; }
                if ((files.contype == 2) && ((set.dirs.length > 0) || set.files.some(function (f) { return f.file.size == 0; }))) { notice("En SFTP, seuls les fichiers non vides peuvent être envoyés."); return false; }

                var diff = await compare(set, p13filetree.dir || [], function (d) { return remoteList(base + '/' + d); }, win);
                if (diff.problem) { notice(diff.problem); return false; }
                if (!await askReplace(diff.over)) return false;
                if (moved()) { notice("Envoi annulé : le dossier affiché a changé."); return false; }
                hideBar();

                diff.missing.forEach(function (p) { files.sendText({ action: 'mkdir', reqid: 1, path: base + '/' + p }); });
                // L'envoi d'origine ne sait pas transmettre un fichier vide : on le crée directement
                set.files.forEach(function (f) { if (f.file.size == 0) { files.sendText({ action: 'mkfile', reqid: 1, path: base + '/' + f.path }); } });
                var list = set.files.filter(function (f) { return f.file.size > 0; }).map(function (f) {
                    if (f.path != f.file.name) { Object.defineProperty(f.file, 'name', { value: f.path }); } // L'agent joint ce chemin au dossier ouvert
                    return f.file;
                });
                if (list.length > 0) { p13uploadFileContinue(1, list); } else { p13folderup(9999); }
                return true;
            } catch (ex) {
                notice("Envoi annulé : " + ((ex && ex.message) || "lecture impossible") + ".");
                return false;
            } finally { busy = false; }
        }

        // ---------------------------------------------------------------- Onglet Dossiers : télécharger une sélection en zip
        var zipJob = null, zipButton = null, nativeZip = document.getElementById('p13ZipButton');
        if (nativeZip) {
            zipButton = document.createElement('input');
            zipButton.type = 'button'; zipButton.id = 'mcxZipButton'; zipButton.value = "Télécharger en zip"; zipButton.disabled = true;
            zipButton.title = "Compresse la sélection, dossiers compris, puis la télécharge";
            zipButton.className = nativeZip.className;
            zipButton.style.marginRight = '2px';
            zipButton.addEventListener('click', zipDownload);
            nativeZip.parentNode.insertBefore(zipButton, nativeZip.nextSibling);
            // Suit exactement la disponibilité du bouton Zip d'origine
            var syncZip = function () { zipButton.disabled = nativeZip.disabled || !window.files || (files.contype == 2); zipButton.style.display = nativeZip.style.display; };
            new MutationObserver(syncZip).observe(nativeZip, { attributes: true, attributeFilter: ['disabled', 'style'] });
            syncZip();
        }

        function zipDownload() {
            var problem = filesProblem();
            if (problem) { notice(problem); return; }
            if (window.xxdialogMode || zipJob) return;
            var names = [], boxes = document.getElementsByName('fd');
            for (var i = 0; i < boxes.length; i++) { if (boxes[i].checked) { names.push(p13filetree.dir[boxes[i].value].n); } }
            if (names.length == 0) return;
            // Nom unique : la commande zip remplacerait sans prévenir un fichier du même nom
            var name = ((names.length == 1) ? names[0] : 'selection') + '-' + new Date().toISOString().replace(/\D/g, '').substring(0, 14) + '.zip';
            zipJob = { tunnel: files, node: currentNode, path: p13filetreelocation.join('/'), name: name };
            files.sendText({ action: 'zip', path: zipJob.path, files: names, output: name });
        }

        async function zipFinished() {
            var j = zipJob;
            zipJob = null;
            if (!j || (window.files !== j.tunnel)) return;
            try {
                var dir = await remoteList(j.path), f = (dir || []).filter(function (x) { return x.n == j.name; })[0];
                if (!f) { notice("Aucun zip créé : opération annulée ou écriture refusée."); return; }
            } catch (ex) { notice("Zip : " + ex.message + "."); return; }
            // Même lien que le bouton Télécharger d'origine : le serveur vérifie les droits
            downloadFile('devicefile.ashx?c=' + authCookie + '&m=' + j.node.meshid.split('/')[2] + '&n=' + j.node._id.split('/')[2] + '&f=' + encodeURIComponentEx(j.path + '/' + j.name), encodeURIComponentEx(j.name));
            notice("Téléchargement lancé. Une fois terminé, tu peux supprimer « " + j.name + " » de la machine distante.", [["Supprimer le zip distant", function () {
                if (window.files !== j.tunnel) { notice("Connexion fermée : supprime le zip à la main."); return; }
                files.sendText({ action: 'rm', reqid: 1, path: j.path, delfiles: [j.name], rec: false });
                p13folderup(9999);
            }], ["Le garder", noop]], true);
        }

        // ---------------------------------------------------------------- Bureau : fichiers
        // Le navigateur ne connaît pas le dossier ouvert à distance. Les fichiers sont donc envoyés dans un dossier
        // temporaire, mis dans le presse-papiers Windows distant, puis collés par un vrai Ctrl+V.
        // Sans le droit « commandes à distance », ou si PowerShell est bloqué, ils vont sur le Bureau distant.
        // L'envoi passe par un tunnel « fichiers » séparé (mêmes droits, même accord demandé).
        var transfer = null, chosenDesk = {}, noPaste = {}, runWaiting = {}, inputCount = 0;

        // Saisie de l'utilisateur pendant l'envoi : la fenêtre active a pu changer
        ['mousedown', 'keydown'].forEach(function (n) {
            window.addEventListener(n, function (e) {
                if (!e.repeat && !((e.target instanceof Element) && e.target.closest('#mcxBar, #mcxFull'))) { inputCount++; }
            }, true);
        });

        // Mêmes conditions que l'interface d'origine et que le serveur (droit 131072 : commandes à distance)
        function canPasteFiles() {
            var r = window.currentNode ? GetNodeRights(currentNode) : 0;
            return deskReady() && canSet() && isWindowsNode(currentNode) && ((r == 0xFFFFFFFF) || ((r & 131072) != 0)) && !noPaste[currentNode._id];
        }

        // Exécute un script PowerShell dans la session de l'utilisateur ; renvoie ce qui suit « mcx: », ou null
        function runUser(node, script) {
            return new Promise(function (ok) {
                var id = 'mcx' + Date.now() + '-' + (++lsCount), timer = setTimeout(function () { delete runWaiting[id]; ok(null); }, 20000);
                runWaiting[id] = function (result) {
                    clearTimeout(timer); delete runWaiting[id];
                    var m = /mcx:([A-Za-z0-9+\/=]+)/.exec(String(result));
                    ok(m ? m[1] : null);
                };
                meshserver.send({ action: 'runcommands', nodeids: [node._id], type: 2, cmds: script, runAsUser: 2, reply: true, responseid: id });
            });
        }

        // Scripts sur une ligne par instruction et sans accent : PowerShell les lit sur son entrée standard.
        // Le premier supprime aussi nos anciens dossiers temporaires (plus d'un jour).
        function prepareScript(id) {
            return "$t=(Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName\r\n" +
                "Get-ChildItem -LiteralPath $t -Filter 'mcx-paste-*' | Where-Object { $_.PSIsContainer -and $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue\r\n" +
                "$d=New-Item -ItemType Directory -Path (Join-Path $t 'mcx-paste-" + id + "') -ErrorAction SilentlyContinue\r\n" +
                "if ($d) { 'mcx:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.FullName)) }";
        }
        function clipboardScript(id) {
            return "Add-Type -AssemblyName System.Windows.Forms\r\n" +
                "$l=New-Object System.Collections.Specialized.StringCollection\r\n" +
                "Get-ChildItem -Force -LiteralPath (Join-Path (Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName 'mcx-paste-" + id + "') | ForEach-Object { [void]$l.Add($_.FullName) }\r\n" +
                "try { [Windows.Forms.Clipboard]::SetFileDropList($l); 'mcx:' + $l.Count } catch { 'erreur: ' + $_.Exception.Message }";
        }

        function filesAllowed() {
            var tab = document.getElementById('MainDevFiles');
            if (tab && (getComputedStyle(tab).display != 'none')) return true;
            notice("Tu n'as pas accès aux fichiers de cette machine.");
            return false;
        }

        function openTunnel(node) {
            var inbox = [], waiter = null, closed = false, t = {}, redir;
            function pump() {
                if (!waiter) return;
                while (inbox.length > 0) {
                    var m = inbox.shift();
                    if (waiter.want(m)) { var w = waiter; waiter = null; clearTimeout(w.timer); w.ok(m); return; }
                }
                if (closed) { var c = waiter; waiter = null; clearTimeout(c.timer); c.ko(new Error(t.reason || "connexion fermée par la machine distante")); }
            }
            t.next = function (want, ms) {
                return new Promise(function (ok, ko) {
                    waiter = { want: want, ok: ok, ko: ko, timer: setTimeout(function () { waiter = null; ko(new Error("la machine distante ne répond pas")); }, ms || 30000) };
                    pump();
                });
            };
            redir = CreateAgentRedirect(meshserver, CreateRemoteFiles(function (data) {
                var m = null;
                try { m = JSON.parse(decode_utf8(data)); } catch (ex) { try { m = JSON.parse(data); } catch (ex2) { } }
                if (m) { inbox.push(m); pump(); }
            }), serverPublicNamePort, authCookie, authRelayCookie, domainUrl);
            redir.contype = 1;
            redir.options = {};
            redir.onStateChanged = function (r, state) {
                if (state == 3) { inbox.push({ mcxOpen: true }); }
                if (state == 0) { closed = true; }
                pump();
            };
            // Messages de l'agent : attente ou refus de l'utilisateur distant
            redir.onConsoleMessageChange = function () {
                if (!redir.consoleMessage) return;
                t.reason = redir.consoleMessage;
                if (!closed) { notice("Machine distante : " + redir.consoleMessage, [["Annuler", t.cancel]], true); }
            };
            t.json = function (o) { redir.sendText(o); };
            t.bytes = function (b) { redir.send(b); };
            t.close = function () { closed = true; redir.Stop(); pump(); };
            t.cancel = function () { t.cancelled = true; t.json({ action: 'uploadcancel', reqid: 1 }); t.close(); };
            t.ls = async function (path, ms) {
                var id = 'mcx' + (++lsCount);
                t.json({ action: 'ls', reqid: id, path: path });
                return (await t.next(function (m) { return m.reqid === id; }, ms || 15000)).dir;
            };
            redir.Start(node._id);
            return t;
        }

        // Dossiers « Bureau » des utilisateurs connectés, OneDrive compris
        async function findDesktops(t, node) {
            var out = [], dirs = function (l) { return (l || []).filter(function (x) { return x.t != 3; }).map(function (x) { return x.n; }); };
            var profiles = dirs(await t.ls('C:/Users', 90000)); // L'utilisateur distant doit parfois accepter
            t.reason = null;
            for (var i = 0; i < (node.users || []).length; i++) {
                var parts = node.users[i].toLowerCase().split('\\'), user = parts.pop(), domain = parts.pop();
                for (var j = 0; j < profiles.length; j++) {
                    var n = profiles[j].toLowerCase(), long = user + '.' + domain;
                    if ((n != user) && (!domain || ((n != long) && !(n.startsWith(long + '.') && /^\d{3}$/.test(n.substring(long.length + 1)))))) continue;
                    var home = 'C:/Users/' + profiles[j], inside = dirs(await t.ls(home)), found = [];
                    for (var k = 0; k < inside.length; k++) {
                        if (!/^onedrive/i.test(inside[k])) continue;
                        dirs(await t.ls(home + '/' + inside[k])).forEach(function (x) { if (/^(desktop|bureau)$/i.test(x)) { found.push(home + '/' + inside[k] + '/' + x); } });
                    }
                    inside.forEach(function (x) { if (/^desktop$/i.test(x)) { found.push(home + '/' + x); } });
                    found.forEach(function (p) { if (!out.some(function (o) { return o.path == p; })) { out.push({ user: profiles[j], path: p }); } });
                }
            }
            return out;
        }

        async function uploadOne(t, base, f, onProgress) {
            var size = f.file.size, pos = 0, flying = 0;
            if (size == 0) { t.json({ action: 'mkfile', reqid: 1, path: base + '/' + f.path }); return; }
            var answer = async function (action) {
                var m = await t.next(function (m) { return (m.action == action) || (m.action == 'uploaderror'); }, 60000);
                if (m.action == 'uploaderror') throw new Error("écriture refusée pour « " + f.path + " » (droits, disque plein ou fichier ouvert)");
            };
            t.json({ action: 'upload', reqid: 1, path: base, name: f.path, size: size });
            await answer('uploadstart');
            while (pos < size) {
                var part = new Uint8Array(await f.file.slice(pos, pos + 65536).arrayBuffer()), block = part;
                // Même convention que l'envoi d'origine : un zéro en tête évite la confusion avec du JSON
                if ((part[0] == 123) || (part[0] == 0)) { block = new Uint8Array(part.length + 1); block.set(part, 1); }
                t.bytes(block);
                pos += part.length;
                if (++flying >= 8) { await answer('uploadack'); flying--; }
                onProgress(part.length);
            }
            while (flying > 0) { await answer('uploadack'); flying--; }
            t.json({ action: 'uploaddone', reqid: 1 });
            await answer('uploaddone');
        }

        async function sendFromDesk(roots) {
            if (!filesAllowed()) return;
            if (transfer) { notice("Un envoi est déjà en cours."); return; }
            var node = currentNode, other = ["Choisir le dossier", function () { if (window.currentNode && (currentNode._id == node._id)) { stage(roots); } }];
            var direct = canPasteFiles(), before = inputCount;
            if (!direct && (!isWindowsNode(node) || !node.users || (node.users.length == 0))) { notice("Aucun Bureau Windows ouvert n'a été trouvé sur cette machine.", [other, ["Annuler", noop]], true); return; }
            var t = null;
            transfer = true;
            try {
                notice("Préparation de l'envoi…", null, true);
                var set = await expand(roots);
                if (set.dirs.length + set.files.length == 0) { notice("Rien à envoyer."); return; }
                var what = (roots.length == 1) ? "« " + (roots[0].entry || roots[0].file).name + " »" : roots.length + " éléments", one = roots.length == 1;
                var total = set.files.reduce(function (n, f) { return n + f.file.size; }, 0), sent = 0, shown = -1;
                var progress = function (n) {
                    sent += n;
                    var pc = total ? Math.min(99, Math.floor(sent * 100 / total)) : 99;
                    if (pc == shown) return;
                    shown = pc;
                    var label = bar.querySelector('.mcxProgress');
                    if (!label) {
                        if (bar.className != '') return; // Un autre message est affiché
                        notice('', [["Annuler", t.cancel]], true);
                        label = bar.firstChild; label.className = 'mcxProgress';
                    }
                    label.textContent = "Envoi vers la machine distante… " + pc + " %";
                };
                var sendAll = async function (base, dirs) {
                    hideBar();
                    progress(0);
                    dirs.forEach(function (p) { t.json({ action: 'mkdir', reqid: 1, path: base + '/' + p }); });
                    for (var i = 0; i < set.files.length; i++) { await uploadOne(t, base, set.files[i], progress); }
                    await t.ls(base); // Laisse l'agent terminer avant de continuer
                };

                if (direct) {
                    var id = Date.now().toString(36) + Math.random().toString(36).substring(2, 8), temp = await runUser(node, prepareScript(id));
                    try { temp = temp ? new TextDecoder().decode(Uint8Array.from(atob(temp), function (c) { return c.charCodeAt(0); })).replace(/\\/g, '/') : null; } catch (ex) { temp = null; }
                    if (temp) {
                        t = openTunnel(node);
                        await t.next(function (m) { return m.mcxOpen; });
                        if (await t.ls(temp, 90000) == null) throw new Error("dossier temporaire distant inaccessible"); // L'utilisateur distant doit parfois accepter
                        t.reason = null;
                        await sendAll(temp, set.dirs);
                        if (await runUser(node, clipboardScript(id))) {
                            var here = function () { return window.currentNode && (currentNode._id == node._id) && deskReady() && !pending; };
                            var paste = function () {
                                if (!here()) { notice("Collage annulé : reviens sur l'écran de cette machine, puis fais Ctrl+V."); return; }
                                sendRemoteV();
                                notice(what + (one ? " est collé" : " sont collés") + " dans la fenêtre distante active. Si rien n'apparaît, clique dans le dossier voulu et refais Ctrl+V.");
                            };
                            stopCopy();
                            lastSync = null; localFresh = false; // Le prochain Ctrl+V colle ces fichiers sans les renvoyer
                            // Ne colle pas à l'aveugle si l'utilisateur a cliqué ou tapé pendant l'envoi
                            if (here() && (inputCount == before)) { paste(); }
                            else { notice(what + (one ? " est prêt." : " sont prêts.") + " Ouvre le dossier voulu, puis :", [["Coller ici", paste], ["Fermer", noop]], true); }
                            return;
                        }
                        t.close(); t = null;
                    }
                    noPaste[node._id] = true; // Inutile de réessayer avant le prochain chargement de la page
                    sent = 0; shown = -1;
                }

                t = openTunnel(node);
                await t.next(function (m) { return m.mcxOpen; });
                var desks = await findDesktops(t, node), target = null;
                if (desks.length == 0) { notice("Le Bureau de l'utilisateur distant n'a pas été trouvé.", [other, ["Annuler", noop]], true); return; }
                if (desks.length == 1) { target = desks[0]; } else {
                    target = desks.filter(function (d) { return d.path == chosenDesk[node._id]; })[0] || await new Promise(function (r) {
                        notice("Plusieurs Bureaux possibles. Où envoyer ?", desks.map(function (d) { return [d.path.substring(9), function () { r(d); }]; }).concat([["Annuler", function () { r(null); }]]), true);
                    });
                    if (!target) return;
                    chosenDesk[node._id] = target.path;
                }
                var root = await t.ls(target.path);
                if (root == null) { notice("Envoi annulé : accès refusé au Bureau distant."); return; }
                var diff = await compare(set, root, function (d) { return t.ls(target.path + '/' + d); }, true);
                if (diff.problem) { notice(diff.problem); return; }
                if (!await askReplace(diff.over)) return;

                await sendAll(target.path, diff.missing);
                notice(what + (one ? " est" : " sont") + " sur le Bureau distant de " + target.user + " (" + target.path.replace(/\//g, '\\') + ")." + (direct ? " Le collage direct n'a pas fonctionné sur cette machine." : ""));
            } catch (ex) {
                notice((t && t.cancelled) ? "Envoi annulé." : "Envoi interrompu : " + ((ex && ex.message) || "lecture impossible") + ".", (t && t.cancelled) ? null : [["Fermer", noop]], !(t && t.cancelled));
            } finally {
                transfer = null;
                if (t) { t.close(); }
            }
        }

        // Sur demande seulement : choisir soi-même le dossier dans l'onglet Dossiers
        function stage(roots) {
            if (!filesAllowed()) return;
            staged = { node: currentNode._id, roots: roots };
            go(13);
            var b = document.getElementById('p13Connect');
            if (!window.files && b && !b.disabled && (b.style.display != 'none')) { connectFiles(null, 1); }
            offerStaged();
        }
        function offerStaged() {
            var s = staged, n = s.roots.length;
            notice(((n == 1) ? "1 élément prêt." : n + " éléments prêts.") + " Ouvre le dossier de destination, puis :", [["Envoyer ici", async function () {
                if (!window.currentNode || (currentNode._id != s.node) || (window.xxcurrentView != 13)) { staged = null; notice("Envoi annulé : tu as changé de machine ou d'onglet."); return; }
                var p = filesProblem();
                if (p) { notice(p, [["Continuer", offerStaged]], true); return; }
                staged = null;
                await sendRoots(s.roots);
            }], ["Annuler", function () { staged = null; }]], true);
        }

        // ---------------------------------------------------------------- Coller et déposer
        function editable(e) { return e && (e.isContentEditable || (e.tagName == 'TEXTAREA') || ((e.tagName == 'INPUT') && ['button', 'checkbox', 'radio', 'submit'].indexOf(e.type) < 0)); }

        document.addEventListener('paste', function (e) {
            var dt = e.clipboardData;
            if (!dt || window.xxdialogMode) return;
            if ((window.xxcurrentView == 13) && !editable(e.target) && hasFiles(dt)) {
                e.preventDefault();
                sendRoots(grab(dt));
                return;
            }
            if (pasteFallback == null) return; // Ne vient pas d'un Ctrl+V intercepté sur le bureau
            clearTimeout(pasteFallback); pasteFallback = null;
            e.preventDefault();
            if (!deskReady() || pending) return;
            var text = dt.getData('text/plain');
            if (text) { pasteText(text); }
            else if (hasFiles(dt) && localFresh) { sendFromDesk(grab(dt)); }
            else { sendRemoteV(); }
        }, true);

        window.p13fileDragDrop = function (e) {
            haltEvent(e);
            QV('p13bigfail', false);
            QV('p13bigok', false);
            if (window.xxdialogMode || !hasFiles(e.dataTransfer)) return;
            sendRoots(grab(e.dataTransfer));
        };

        var baseDeskDrop = window.p11fileDragDrop;
        window.p11fileDragDrop = function (e) {
            var dt = e.dataTransfer;
            var script = hasFiles(dt) && (dt.files.length == 1) && /\.(bat|ps1|sh|agentconsole|txt)$/i.test(dt.files[0].name);
            if (window.xxdialogMode || !hasFiles(dt) || script || !window.desktop || (desktop.State != 3)) { return baseDeskDrop.apply(this, arguments); }
            haltEvent(e);
            QV('p11bigfail', false);
            QV('p11bigok', false);
            sendFromDesk(grab(dt));
        };

        // ---------------------------------------------------------------- Bureau : plein écran façon Bureau à distance
        // L'image occupe tout l'écran ; une barre en haut se masque seule et revient quand la souris touche le bord.
        var baseToggleFull = window.deskToggleFull;
        if (typeof baseToggleFull == 'function') {
            var body = document.body, full = document.createElement('div'), hideTimer = null, pinned = false;
            try { pinned = localStorage.getItem('mcxPin') == '1'; } catch (ex) { }
            full.id = 'mcxFull';
            var button = function (text, title, action) {
                var e = document.createElement('button');
                e.type = 'button'; e.textContent = text; e.title = title; e.setAttribute('aria-label', title); e.tabIndex = -1;
                e.addEventListener('mousedown', function (ev) { ev.preventDefault(); }); // Garde le clavier sur la machine distante
                e.addEventListener('click', action);
                full.appendChild(e);
                return e;
            };
            var pin = button('\uD83D\uDCCC', "Garder la barre affichée", function () {
                pinned = !pinned;
                try { localStorage.setItem('mcxPin', pinned ? '1' : '0'); } catch (ex) { }
                pin.setAttribute('aria-pressed', pinned);
            });
            pin.setAttribute('aria-pressed', pinned);
            var label = document.createElement('span');
            full.appendChild(label);
            var tools = button("Commandes", "Afficher ou masquer les barres d'outils", function () {
                tools.setAttribute('aria-pressed', body.classList.toggle('mcxTools'));
                deskAdjust();
            });
            button('\u2750', "Quitter le plein écran", function () { deskToggleFull({}); });
            button('\u2715', "Se déconnecter", function () { deskToggleFull({}); if (window.desktop) { connectDesktop(null, 0); } }).className = 'mcxClose';
            body.appendChild(full);

            var showFull = function () { clearTimeout(hideTimer); hideTimer = null; full.classList.add('mcxShow'); };
            var hideFull = function (ms) {
                if (hideTimer) return;
                hideTimer = setTimeout(function () { hideTimer = null; if (!pinned && !full.matches(':hover')) { full.classList.remove('mcxShow'); } }, ms);
            };
            window.addEventListener('mousemove', function (e) {
                if (!body.classList.contains('mcxRemote')) return;
                if ((e.clientY <= 2) || full.contains(e.target)) { showFull(); } else if (!pinned && full.classList.contains('mcxShow')) { hideFull(700); }
            }, true);

            window.deskToggleFull = function (e) {
                // Maj + clic garde l'ancien mode, dans la page seulement
                var remote = !window.fullscreen && (window.xxcurrentView == 11) && window.desktop && (desktop.State == 3) && !(e && e.shiftKey);
                if (remote) {
                    label.textContent = currentNode.name;
                    body.classList.add('mcxRemote');
                    showFull(); hideFull(3000);
                } else {
                    body.classList.remove('mcxRemote', 'mcxTools');
                    tools.setAttribute('aria-pressed', false);
                    full.classList.remove('mcxShow');
                }
                var result = baseToggleFull.call(this, remote ? { shiftKey: true } : (e && e.shiftKey && !window.fullscreen) ? { shiftKey: false } : (e || {}));
                setTimeout(deskAdjust, 100);
                return result;
            };
            document.addEventListener('fullscreenchange', function () {
                // Sortie par le navigateur (Échap maintenu, F11) : revenir à la page normale
                if (!document.fullscreenElement && window.fullscreen && body.classList.contains('mcxRemote')) {
                    if (navigator.keyboard && navigator.keyboard.unlock) { navigator.keyboard.unlock(); }
                    window.browserfullscreen = false;
                    deskToggleFull({});
                }
                deskAdjust();
            });
        }
    }
})();
