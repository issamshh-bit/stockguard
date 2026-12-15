# StockGuard

StockGuard aide une petite boutique à gérer les disponibilités et les réservations. Un gestionnaire crée et réapprovisionne le catalogue ; un opérateur réserve, confirme ou annule. Les mouvements montrent la quantité concernée, l’auteur et la date.

Le scénario central : **il reste un exemplaire et deux personnes le demandent en même temps**. PostgreSQL n’accorde la réservation qu’à une seule. Le stock, la réservation et son mouvement sont enregistrés dans la même transaction, ou pas du tout.

## Démarrer

Prérequis : Docker Engine avec Docker Compose, et Python 3 si vous utilisez le test HTTP.

1. Copier `.env.example` dans `.env`. Choisir un mot de passe pour PostgreSQL et deux mots de passe locaux distincts (12 caractères minimum) pour les comptes `manager` et `operator`. Ne pas commiter `.env`.
2. Lancer `docker compose up --build --wait`.
3. Ouvrir [StockGuard sur localhost](http://127.0.0.1:8080). Se connecter comme gestionnaire, créer un produit d’une unité, puis se connecter comme opérateur. Réserver l’exemplaire : le stock disponible passe à zéro. Annuler : il revient à un. Vérifier les mouvements dans l’interface.

`docker compose down` arrête les conteneurs et conserve le volume PostgreSQL. `docker compose down -v` efface les données ; réserver cette commande aux environnements jetables.

## Architecture

```mermaid
flowchart LR
    B[Navigateur · React et TypeScript] --> N[Nginx · même origine]
    N --> A[Spring Boot · API REST]
    A --> P[(PostgreSQL · Flyway)]
    A --> R[(Redis · profil partagé)]
    M[Prometheus] -. métriques .-> A
```

- **Interface** : catalogue, recherche par nom ou SKU, filtre de stock faible (de 0 à 5 unités incluses), formulaires, réservations, historique. Les filtres portent sur les articles déjà chargés et ne modifient pas les totaux du tableau de bord. Les décisions de stock proviennent toujours de l’API.
- **API** : controllers pour le contrat HTTP, service transactionnel pour les règles métier, SQL paramétré via Spring JDBC. L’expiration et l’annulation concurrentes reposent sur une transition conditionnelle ; une réservation ne remet pas deux fois les unités en stock.
- **Sécurité** : authentification Spring Security, mots de passe hachés, rôles vérifiés au serveur, protection CSRF et session côté serveur. Les identifiants locaux sont créés par variables d’environnement et ne sont pas inclus dans le dépôt. Changer les variables sur une base déjà initialisée ne change pas les mots de passe déjà enregistrés.
- **Disponibilité** : une requête qui réserve des unités décide dans PostgreSQL, jamais à partir d’une réponse en cache. En cas de stock insuffisant, l’API retourne 409.
- **Observabilité** : disponibilité et métriques HTTP/JVM via Actuator et Prometheus. Les métriques ne sont pas publiques via Nginx.

## Contrat HTTP

| Action | Route | Rôle |
|---|---|---|
| Se connecter et obtenir son rôle | `POST /api/login`, `GET /api/me` | Gestionnaire ou opérateur |
| Lire le catalogue et ses quantités | `GET /api/products` | Connecté |
| Créer et réapprovisionner | `POST /api/products`, `POST /api/products/{id}/replenish` | Gestionnaire |
| Créer, confirmer ou annuler une réservation | `POST /api/reservations`, `POST /api/reservations/{id}/confirm`, `POST /api/reservations/{id}/cancel` | Connecté |
| Lire réservations et mouvements | `GET /api/reservations`, `GET /api/movements` | Connecté |

Les écritures et la connexion demandent le jeton obtenu via `GET /api/csrf`. La connexion prend un formulaire `application/x-www-form-urlencoded`. Reprendre un jeton après la connexion ou la déconnexion.

## Vérifier et exploiter

- Backend : `cd backend && mvn -B verify` (Java 21 et Maven). L’intégration utilise PostgreSQL, pas H2. Sous Linux, exécuter le test avec un compte non-root.
- Frontend : `cd frontend && npm ci && npm run build`.
- Stack : suivre [le guide d’exploitation](ops/OPERATIONS.md) pour le test HTTP, le profil Prometheus et les deux instances.
- Navigateur : test reproductible dans `qa/browser.cjs`. Installer `playwright-core` dans un dossier de test, fournir son chemin via `NODE_PATH`, puis lancer le script avec Chromium et les deux mots de passe locaux en variables d’environnement. Le test écrit un produit de test dans la base de l’environnement visé : utiliser une base dédiée.
- GitHub Actions : le workflow fourni compile et teste, puis vise le stack conteneurisé. Le fichier ne publie ni image ni site.

## Limites avant un déploiement public

La configuration Compose livrée est pour un poste local : elle écoute sur la boucle locale, sans TLS. Pour ouvrir l’application à d’autres utilisateurs : configurer HTTPS et les cookies sécurisés, remplacer les comptes locaux par un provisionnement adapté, limiter les requêtes de connexion, isoler la base et Redis, tester une restauration et configurer des alertes.

Deux réplicas ne rendent pas Redis ni PostgreSQL hautement disponibles. Une amélioration de capacité n’est pas présumée : il faut comparer les mesures de charge, les erreurs et les temps de réponse avec un puis deux réplicas. Aucun service cloud n’est créé par ce dépôt.

## Aperçu et résultats

![Écran de connexion de StockGuard](docs/captures/connexion.png)

- [Scénarios et limites de validation](docs/VALIDATION.md)
- [Validation Docker sur Windows et résultats du test de charge](docs/VALIDATION-WINDOWS.md)

### Historique par produit

Dans le catalogue, cliquer sur un SKU ouvre les mouvements du produit. Le filtre peut aussi être modifié dans la vue Mouvements.

`GET /api/movements?productId=<UUID>` sélectionne le produit côté PostgreSQL avant de limiter les résultats à ses 250 derniers mouvements. Sans paramètre, la limite de 250 s'applique à la vue globale. La migration Flyway V2 ajoute un index pour cette recherche. Aucun changement de quantité, de réservation ou de permissions n'est introduit.
