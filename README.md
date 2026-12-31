# Interface modernisée pour MeshCentral

Ce projet améliore l'interface web de [MeshCentral](https://github.com/Ylianst/MeshCentral) : copier-coller avec le bureau distant, transfert de fichiers, plein écran façon Bureau à distance Windows, reconnexion automatique et liste des machines plus claire.

Il tient en **deux fichiers**, placés à côté de MeshCentral :

```text
dossier de MeshCentral/
├── node_modules/meshcentral/     ← MeshCentral, non modifié
├── meshcentral-data/             ← comptes et configuration, non modifiés
└── meshcentral-web/
    └── public/
        ├── scripts/custom.js     ← fonctions
        └── styles/custom.css     ← apparence
```

Il n'y a rien à installer sur les machines distantes. Pour revenir à l'interface d'origine, il suffit de retirer ces deux fichiers.

**Sommaire :** [Fonctionnalités](#fonctionnalités) · [Prérequis](#prérequis) · [Installation sous Linux](#installation-sous-linux) · [Installation sous Windows](#installation-sous-windows) · [Vérification](#vérification) · [Mise à jour](#mise-à-jour) · [Désinstallation](#désinstallation) · [Droits et sécurité](#droits-et-sécurité) · [Limites](#limites) · [Dépannage](#dépannage)

---

## Fonctionnalités

### Copier-coller du texte

| Action dans le Bureau distant | Résultat |
|---|---|
| **Ctrl+V** | Colle à distance le texte copié sur votre PC |
| **Ctrl+C** ou **Ctrl+X** | Copie aussi le texte distant sur votre PC |

### Envoyer des fichiers et des dossiers

- **Dans le Bureau distant (Windows)** : copiez des fichiers sur votre PC, cliquez dans le dossier distant voulu, puis faites **Ctrl+V**. Le glisser-déposer fonctionne aussi.
- **Si le collage direct n'est pas possible** : les fichiers sont envoyés sur le Bureau de l'utilisateur distant.
- **Dans l'onglet Dossiers** : Ctrl+V ou glisser-déposer envoie les fichiers dans le dossier affiché, sous-dossiers compris. Une confirmation est demandée avant de remplacer un fichier.

### Récupérer des fichiers distants

- **Depuis le Bureau distant (Windows)** : sélectionnez les fichiers, faites **Ctrl+C**, puis cliquez sur **Télécharger les fichiers**. Après une copie à la souris, utilisez **Récupérer les fichiers copiés**, dans la barre du bas.
- **Depuis l'onglet Dossiers** : cochez les éléments, puis cliquez sur **Télécharger en zip**.

Un fichier seul est téléchargé tel quel. Un dossier ou plusieurs fichiers arrivent dans un zip.

### Plein écran façon Bureau à distance

L'écran distant occupe toute la place. Une barre bleue apparaît quand la souris touche le haut de l'écran :

| Bouton | Action |
|---|---|
| 📌 | Garde la barre affichée |
| **Ctrl+Alt+Suppr** | Envoie cette combinaison à la machine distante |
| **Tâches** | Ouvre le Gestionnaire des tâches (Windows) |
| **Verrouiller** | Verrouille la session distante, après confirmation |
| **Capture** | Enregistre une image de l'écran distant |
| **Fichiers copiés** | Télécharge les fichiers copiés à distance |
| **Écran 1, Écran 2, Tous** | Choisit l'écran, s'il y en a plusieurs |
| **Commandes** | Affiche ou masque les barres d'outils de MeshCentral |
| ❐ / ✕ | Quitte le plein écran / se déconnecte |

Un bouton est masqué si le compte n'a pas le droit correspondant.

### Reconnexion après une coupure

- Si la machine redémarre ou perd le réseau, son Bureau se reconnecte dès son retour, pendant 15 minutes au maximum. Il faut rester sur l'onglet Bureau.
- Après une coupure du serveur, la page revient sur la machine ouverte si la session est toujours valide.
- Si la session a été fermée alors que la machine est en ligne, un bouton **Reconnecter** est proposé. Un refus de l'utilisateur distant arrête les essais.

### Liste des machines

- Filtres avec compteurs : **Toutes**, **En ligne**, **Hors ligne**, **Favoris**.
- Favoris avec l'étoile ☆, liés au compte MeshCentral.
- Machines récentes, mémorisées dans le navigateur.
- Bouton **Bureau** sur chaque machine, pour ouvrir l'écran et se connecter en un clic.

### Apparence

- Page de connexion moderne, claire ou sombre, adaptée au mobile.
- Interface classique rafraîchie, avec prise en charge du mode nuit.

Les fonctions marchent avec l'interface classique et l'interface moderne de MeshCentral. Le nouvel habillage des pages principales concerne l'interface classique.

---

## Prérequis

| Élément | Nécessaire |
|---|---|
| MeshCentral | Version **1.3.1**, celle utilisée pour les tests |
| Node.js | Version 20 ou plus récente (exigée par MeshCentral 1.3.1) |
| Navigateur | Chrome ou Edge récent |
| Adresse du serveur | **HTTPS**, sinon le navigateur bloque la copie vers votre PC |
| Machine distante | Windows avec PowerShell 5 ou plus récent, pour coller et récupérer des fichiers depuis le Bureau |

> Le script s'appuie sur des fonctions internes de MeshCentral. Avec une autre version, essayez d'abord sur un serveur de test.

---

## Installation sous Linux

### Étape 1 : MeshCentral

**MeshCentral est déjà installé ?** Trouvez son dossier, puis passez à l'étape 2 :

```bash
systemctl cat meshcentral | grep ExecStart
```

Le dossier est la partie située avant `/node_modules`. Exemple : `/opt/meshcentral`.

**Nouvelle installation ?** Installez d'abord Node.js 20 ou plus récent ([nodejs.org](https://nodejs.org/fr/download)), et vérifiez avec `node -v`. Ensuite, avec un compte normal autorisé à utiliser `sudo` :

```bash
sudo mkdir -p /opt/meshcentral
sudo chown "$(id -un):$(id -gn)" /opt/meshcentral
cd /opt/meshcentral
npm install meshcentral@1.3.1
```

### Étape 2 : l'interface modernisée

Adaptez la première ligne si votre dossier est différent, puis collez tout le bloc :

```bash
MC=/opt/meshcentral
(
  set -e
  URL=https://raw.githubusercontent.com/abdesssamd/MeshCentral/main/meshcentral-web/public
  [ -d "$MC/node_modules/meshcentral" ] || { echo "MeshCentral introuvable dans $MC"; exit 1; }

  # Télécharger
  TMP=$(mktemp -d)
  curl -fsSL "$URL/scripts/custom.js" -o "$TMP/custom.js"
  curl -fsSL "$URL/styles/custom.css" -o "$TMP/custom.css"

  # Sauvegarder l'ancienne personnalisation, s'il y en a une
  if [ -d "$MC/meshcentral-web" ]; then
    sudo cp -a "$MC/meshcentral-web" "$MC/sauvegarde-meshcentral-web-$(date +%Y%m%d-%H%M%S)"
  fi

  # Installer
  sudo mkdir -p "$MC/meshcentral-web/public/scripts" "$MC/meshcentral-web/public/styles"
  sudo install -m 644 "$TMP/custom.js" "$MC/meshcentral-web/public/scripts/custom.js"
  sudo install -m 644 "$TMP/custom.css" "$MC/meshcentral-web/public/styles/custom.css"
  rm -r "$TMP"
  echo "Interface installée dans $MC/meshcentral-web"
)
```

> Si vous aviez déjà vos propres `custom.js` ou `custom.css`, ils sont remplacés. Reprenez vos réglages depuis la sauvegarde.

### Étape 3 : démarrer

**MeshCentral était déjà installé :** redémarrez-le. Les sessions en cours seront coupées un instant.

```bash
sudo systemctl restart meshcentral
```

**Nouvelle installation :** créez le service, qui démarrera aussi avec la machine.

```bash
cd /opt/meshcentral
node node_modules/meshcentral --install
```

Continuez avec [Premier accès](#premier-accès), puis [Vérification](#vérification).

---

## Installation sous Windows

Ouvrez **PowerShell en tant qu'administrateur**.

### Étape 1 : MeshCentral

**MeshCentral est déjà installé ?** Trouvez son dossier, puis passez à l'étape 2 :

```powershell
Get-CimInstance Win32_Service | Where-Object DisplayName -eq 'MeshCentral' | Select-Object PathName
```

Le dossier est la partie située avant `\winservice` ou `\node_modules`. Exemple : `C:\Program Files\Open Source\MeshCentral`.

**Nouvelle installation ?** Installez d'abord Node.js 20 ou plus récent ([nodejs.org](https://nodejs.org/fr/download)), rouvrez PowerShell et vérifiez avec `node -v`. Ensuite :

```powershell
New-Item -ItemType Directory -Force 'C:\Program Files\Open Source\MeshCentral' | Out-Null
Set-Location 'C:\Program Files\Open Source\MeshCentral'
npm.cmd install meshcentral@1.3.1
```

### Étape 2 : l'interface modernisée

Adaptez la première ligne si votre dossier est différent, puis collez tout le bloc :

```powershell
$MC = 'C:\Program Files\Open Source\MeshCentral'
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $url = 'https://raw.githubusercontent.com/abdesssamd/MeshCentral/main/meshcentral-web/public'
  if (-not (Test-Path "$MC\node_modules\meshcentral")) { throw "MeshCentral introuvable dans $MC" }

  # Télécharger
  $tmp = Join-Path $env:TEMP ('mc-interface-' + [guid]::NewGuid())
  New-Item -ItemType Directory $tmp | Out-Null
  Invoke-WebRequest "$url/scripts/custom.js" -OutFile "$tmp\custom.js" -UseBasicParsing
  Invoke-WebRequest "$url/styles/custom.css" -OutFile "$tmp\custom.css" -UseBasicParsing

  # Sauvegarder l'ancienne personnalisation, s'il y en a une
  if (Test-Path "$MC\meshcentral-web") {
    Copy-Item "$MC\meshcentral-web" "$MC\sauvegarde-meshcentral-web-$(Get-Date -Format yyyyMMdd-HHmmss)" -Recurse
  }

  # Installer
  New-Item -ItemType Directory -Force "$MC\meshcentral-web\public\scripts", "$MC\meshcentral-web\public\styles" | Out-Null
  Copy-Item "$tmp\custom.js" "$MC\meshcentral-web\public\scripts\custom.js" -Force
  Copy-Item "$tmp\custom.css" "$MC\meshcentral-web\public\styles\custom.css" -Force
  Remove-Item $tmp -Recurse
  "Interface installée dans $MC\meshcentral-web"
}
```

> Si vous aviez déjà vos propres `custom.js` ou `custom.css`, ils sont remplacés. Reprenez vos réglages depuis la sauvegarde.

### Étape 3 : démarrer

**MeshCentral était déjà installé :** redémarrez-le. Les sessions en cours seront coupées un instant.

```powershell
Get-Service -DisplayName MeshCentral | Restart-Service
```

**Nouvelle installation :** créez le service, qui démarrera aussi avec la machine.

```powershell
Set-Location 'C:\Program Files\Open Source\MeshCentral'
node node_modules\meshcentral --install
```

---

## Premier accès

Cette partie concerne seulement une nouvelle installation de MeshCentral.

1. Attendez une à deux minutes : le premier démarrage crée les certificats.
2. Ouvrez `https://adresse-du-serveur`. Le port par défaut est 443. S'il est déjà utilisé, MeshCentral en choisit un autre.
3. Un avertissement de certificat est normal au début, car le serveur crée le sien.
4. Créez **tout de suite** votre compte : **le premier compte créé devient administrateur**.
5. Ouvrez dans le pare-feu les ports utilisés par MeshCentral.

Pour le nom du serveur, les ports et un certificat reconnu, suivez la [documentation officielle](https://docs.meshcentral.com/). Faites ces réglages avant d'ajouter des machines, car leurs agents gardent l'adresse du serveur.

---

## Vérification

1. Ouvrez MeshCentral et faites **Ctrl+F5**.
2. Dans **Mes appareils**, les filtres **Toutes / En ligne / Hors ligne / Favoris** doivent apparaître en haut de la liste, dès qu'il y a au moins une machine.
3. Sur une machine de test, ouvrez le Bureau et essayez Ctrl+V avec un texte.
4. Passez en plein écran : la barre bleue doit s'afficher en haut.

---

## Mise à jour

- **De cette interface** : refaites l'étape 2, puis **Ctrl+F5** dans le navigateur. Il n'y a pas besoin de redémarrer.
- **De MeshCentral** : les deux fichiers sont conservés, car ils sont hors de `node_modules`. Refaites ensuite la [vérification](#vérification).

---

## Désinstallation

Retirez les deux fichiers, puis faites **Ctrl+F5**. L'interface d'origine revient ; les comptes et les machines ne sont pas touchés.

Linux :

```bash
MC=/opt/meshcentral
sudo rm "$MC/meshcentral-web/public/scripts/custom.js" "$MC/meshcentral-web/public/styles/custom.css"
```

Windows, en administrateur :

```powershell
$MC = 'C:\Program Files\Open Source\MeshCentral'
Remove-Item "$MC\meshcentral-web\public\scripts\custom.js", "$MC\meshcentral-web\public\styles\custom.css"
```

Pour retrouver une ancienne personnalisation, recopiez ses fichiers depuis le dossier `sauvegarde-meshcentral-web-…`.

---

## Droits et sécurité

L'interface utilise uniquement les commandes existantes de MeshCentral. Le code du serveur, l'authentification et les contrôles d'accès ne sont pas modifiés.

| Fonction | Droits nécessaires sur la machine |
|---|---|
| Copier-coller du texte | Contrôle à distance, sans restriction de saisie |
| Envoyer sur le Bureau distant ou dans l'onglet Dossiers | Accès aux fichiers |
| Coller dans le dossier distant ouvert, récupérer les fichiers copiés | Contrôle à distance, accès aux fichiers **et** commandes à distance |

À savoir :

- **PowerShell** : coller ou récupérer des fichiers depuis le Bureau lance une courte commande PowerShell dans la session de l'utilisateur distant. MeshCentral l'inscrit dans son journal.
- **Copies temporaires** : ces fichiers peuvent passer par un dossier `mcx-paste-…` dans le dossier temporaire de l'utilisateur distant. Les dossiers de plus d'un jour sont supprimés au transfert suivant.
- **Presse-papiers** : l'administrateur peut le bloquer avec `"clipboardGet": false` et `"clipboardSet": false`, dans la section du domaine de `meshcentral-data/config.json`. Un redémarrage est nécessaire.

---

## Limites

**Imposées par le navigateur**

- Il ne peut pas placer des fichiers distants dans le presse-papiers de votre PC. Ils arrivent donc dans les **Téléchargements**.
- Il peut demander une autorisation ou un clic avant de copier un texte.
- Certains raccourcis, comme Alt+Tab ou la touche Windows, ne sont transmis qu'en plein écran, avec Chrome ou Edge.

**De cette version**

- Le copier-coller de texte n'est pas pris en charge vers macOS et Android.
- Coller et récupérer des fichiers depuis le Bureau demande une machine distante Windows. Pour les autres systèmes, utilisez l'onglet Dossiers.
- Les textes ajoutés sont en français uniquement.

**État des tests** : l'interface a été testée dans Chrome et Edge avec des machines simulées. Firefox, le téléchargement réel des fichiers copiés, la reconnexion après un vrai redémarrage et le choix entre plusieurs écrans réels restent à valider.

---

## Dépannage

| Problème | Solution |
|---|---|
| Rien n'a changé | Faites Ctrl+F5. Si `meshcentral-web/public` vient d'être créé, redémarrez MeshCentral. Vérifiez aussi que `https://adresse-du-serveur/scripts/custom.js` affiche le script. |
| Rien n'a changé, avec plusieurs domaines ou un thème | Un dossier `meshcentral-web-NOM`, un réglage `webPublicPath` ou un thème installé peut passer avant ces fichiers. |
| L'apparence a changé, mais pas les fonctions | La version de MeshCentral est sans doute différente. Le script ne s'active pas s'il manque une fonction dont il a besoin. |
| « Copie impossible : le navigateur exige une page HTTPS » | Ouvrez MeshCentral avec une adresse `https://`. |
| Les fichiers vont sur le Bureau distant, pas dans le dossier ouvert | Vérifiez le droit « commandes à distance » et que PowerShell n'est pas bloqué. Rechargez la page avant de réessayer. |
| « Aucun fichier copié sur la machine distante » | Faites Ctrl+C sur le fichier distant, attendez quelques secondes et recommencez. |
| Chrome bloque un téléchargement | Le certificat du serveur n'est probablement pas reconnu. Choisissez « Conserver » si c'est bien votre fichier. |
| La page ne marche plus après une mise à jour de MeshCentral | [Désinstallez](#désinstallation) les deux fichiers pour retrouver l'interface d'origine, puis ouvrez un [ticket](https://github.com/abdesssamd/MeshCentral/issues) avec le numéro de version. |

Pour signaler un problème, indiquez la version de MeshCentral, le navigateur et le système distant. **Ce dépôt est public** : masquez les adresses, noms de machines et comptes sur vos captures.

---

## Projet d'origine

[MeshCentral](https://github.com/Ylianst/MeshCentral) est développé par Ylian Saint-Hilaire et ses contributeurs, sous licence Apache 2.0. Ce dépôt est une personnalisation indépendante et ne contient pas le code de MeshCentral.
