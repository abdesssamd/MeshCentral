/*
 * Presse-papiers et envoi de fichiers simplifiés pour MeshCentral 1.3.x.
 *
 * Bureau  : Ctrl+V envoie le texte local puis colle à distance ; Ctrl+C ramène le texte distant.
 *           Coller ou déposer des fichiers les prépare, puis ouvre l'onglet Dossiers.
 * Dossiers: Ctrl+V et glisser-déposer envoient fichiers et dossiers dans le dossier ouvert.
 *
 * Aucune nouvelle commande : seuls les messages déjà utilisés par MeshCentral sont envoyés
 * (setclip, getclip, ls, mkdir, mkfile, upload, zip, rm). Le serveur contrôle les droits comme avant.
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

        async function sendRoots(roots) {
            var problem = filesProblem();
            if (problem) { notice(problem); return false; }
            busy = true;
            try {
                var tunnel = files, base = p13filetreelocation.join('/'), win = isWindowsNode(currentNode);
                var moved = function () { return (window.files !== tunnel) || (p13filetreelocation.join('/') != base) || !!window.xxdialogMode; };
                var norm = function (n) { return win ? n.toLowerCase() : n; };
                notice("Analyse des fichiers…", null, true);
                var set = await expand(roots);
                if (set.dirs.length + set.files.length == 0) { notice("Rien à envoyer."); return false; }
                if ((files.contype == 2) && ((set.dirs.length > 0) || set.files.some(function (f) { return f.file.size == 0; }))) { notice("En SFTP, seuls les fichiers non vides peuvent être envoyés."); return false; }

                // Contenu distant actuel : dossiers manquants et fichiers qui seraient écrasés
                var listing = { '': p13filetree.dir || [] }, missing = [];
                for (var i = 0; i < set.dirs.length; i++) {
                    var d = set.dirs[i], parent = d.substring(0, Math.max(0, d.lastIndexOf('/'))), name = d.substring(d.lastIndexOf('/') + 1);
                    var found = listing[parent].filter(function (x) { return norm(x.n) == norm(name); })[0];
                    if (found && (found.t == 3)) { notice("Envoi annulé : un fichier nommé « " + d + " » existe déjà à la place du dossier."); return false; }
                    if (found) {
                        listing[d] = await remoteList(base + '/' + d);
                        if (listing[d] == null) { notice("Envoi annulé : accès refusé au dossier « " + d + " »."); return false; }
                    } else { missing.push(d); listing[d] = []; }
                }
                var over = 0, clash = null;
                set.files.forEach(function (f) {
                    var k = f.path.lastIndexOf('/'), dir = listing[f.path.substring(0, Math.max(0, k))], n = norm(f.path.substring(k + 1));
                    dir.forEach(function (x) { if (norm(x.n) == n) { if (x.t == 3) { over++; } else { clash = f.path; } } });
                });
                if (clash) { notice("Envoi annulé : un dossier nommé « " + clash + " » existe déjà à la place du fichier."); return false; }

                var ok = (over == 0) || await new Promise(function (r) {
                    notice(((over == 1) ? "1 fichier existant sera remplacé." : over + " fichiers existants seront remplacés.") + " Continuer ?", [["Remplacer", function () { r(true); }], ["Annuler", function () { r(false); }]], true);
                });
                if (!ok) return false;
                if (moved()) { notice("Envoi annulé : le dossier affiché a changé."); return false; }
                hideBar();

                missing.forEach(function (p) { files.sendText({ action: 'mkdir', reqid: 1, path: base + '/' + p }); });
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
        // Le navigateur ne connaît pas le dossier ouvert à distance : l'utilisateur le choisit dans l'onglet Dossiers.
        function stage(roots) {
            var tab = document.getElementById('MainDevFiles');
            if (!tab || (getComputedStyle(tab).display == 'none')) { notice("Tu n'as pas accès aux fichiers de cette machine."); return; }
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
            else if (hasFiles(dt) && localFresh) { stage(grab(dt)); }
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
            stage(grab(dt));
        };
    }
})();
