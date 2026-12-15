# Validation locale Windows — StockGuard v0.1

Essais réalisés le 15 décembre 2026 sur Docker Desktop, à l'adresse locale http://127.0.0.1:8093, sans déploiement public.

## Démarrage

Les quatre services (frontend Nginx, backend Spring Boot, PostgreSQL et Redis) sont sains. Les comptes manager et operator ont été testés. Le nom du groupe upstream Nginx a été corrigé dans ops/nginx.conf pour ne plus contenir de tiret bas, que Tomcat refuse dans le nom d'hôte du contrôle d'état.

## Persistance

Redémarrage des quatre conteneurs du projet uniquement en conservant le volume PostgreSQL. Avant et après : 1 produit, 2 réservations, 5 mouvements. L'empreinte du contenu de ces trois tables était identique. Ce test ne remplace pas un test de restauration de sauvegarde.

## Charge de lecture

Test PowerShell/.NET sur GET /api/products avec une session opérateur : 10 clients concurrents, 100 requêtes par client, 1 000 au total. Contrôle du statut HTTP et du JSON.

- 0 erreur sur 1 000 requêtes.
- Médiane : 113,4 ms ; 95e percentile : 202,1 ms.
- Débit observé : 69,6 requêtes/s.
- Seuils locaux respectés : moins de 1 % d'erreurs et p95 inférieur à 500 ms.

Mesure sur un seul PC, une seule instance et un catalogue de test d'un produit. Elle ne mesure ni les écritures concurrentes, ni la capacité de production. Le script k6 livré est un outil distinct et n'a pas servi à cette mesure.
