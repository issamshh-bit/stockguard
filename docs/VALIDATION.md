# Vérification de StockGuard 0.1.0

| Contrôle | Résultat |
|---|---|
| Maven / API HTTP | **Réussi : 4 tests**, PostgreSQL réel temporaire, Java 21. Concurrence sur le dernier exemplaire, confirmation, restitution unique après annulation ou expiration, contrôle des rôles et CSRF. |
| Frontend | **Réussi** : compilation TypeScript et build Vite. Audit npm exécuté sur les dépendances du frontend, aucune vulnérabilité connue signalée au moment du test. |
| Navigation Chromium | **Réussi** : connexion gestionnaire, création d’un produit, connexion opérateur, réservation, stock 0, annulation, stock 1, historique, interface à 390 px et déconnexion. Les captures utilisent uniquement des données fictives. |
| Deux instances et Redis | **Réussi** en exécution locale hors Docker : la session et le jeton CSRF fonctionnent sur les deux JVM. Deux appels concurrents, un par instance, donnent une création et un conflit. Les deux instances lisent immédiatement la quantité confirmée en base. |
| Docker Compose et CI | Fichiers vérifiés statiquement (schéma Compose et syntaxe du smoke test) ; le build des images, le routage via Nginx et GitHub Actions n’ont pas été exécutés ici, faute de moteur Docker local et de dépôt publié. |
| Débit maximal / k6 | Script de charge fourni et syntaxe contrôlée ; mesure de capacité non réalisée. |
| Déploiement public | Non réalisé. Pas de configuration de domaine, ni vérification HTTPS ou reprise après panne en production. |

Ces vérifications couvrent les scénarios indiqués ; elles ne garantissent pas l’absence de tout défaut. Le prochain contrôle est `docker compose up --build --wait` sur Docker Desktop, suivi du smoke test du stack décrit dans le guide d’exploitation.
