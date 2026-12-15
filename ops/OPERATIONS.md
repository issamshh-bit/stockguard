# Exécution et vérifications

1. Copier `.env.example` dans `.env` et définir les trois mots de passe locaux (au moins 12 caractères pour les comptes). Les identifiants sont `manager` et `operator`. Ne pas publier `.env` ni réutiliser ces comptes en production.
2. Démarrer avec `docker compose up --build --wait`. L’interface est disponible à `http://127.0.0.1:8080`. La base, Redis et le backend n’exposent pas de port sur l’hôte.
3. En shell Bash, charger les variables locales et lancer le test réel à travers Nginx : `set -a; . ./.env; set +a; python3 ops/smoke.py`. Si le port a changé, fournir aussi `STOCKGUARD_BASE_URL`.
4. Pour deux instances : `docker compose -f compose.yaml -f compose.scale.yaml up --build --wait`. Elles doivent partager la même base et le même Redis. Nginx récupère les réplicas via DNS et ne renvoie pas automatiquement une écriture à un autre replica.
5. Pour les métriques : `docker compose --profile monitoring up -d` puis `http://127.0.0.1:9090`. Prometheus découvre les IP du service backend et collecte chaque instance. Comparer les erreurs et la durée HTTP avant d’affirmer que deux réplicas améliorent la charge.
6. Arrêter avec `docker compose down` ; le volume PostgreSQL reste en place. Ne pas utiliser `down -v` sur des données à conserver.

La configuration fournie est locale. Avant une exposition : ajouter HTTPS et cookies Secure, provisionner des comptes et des secrets propres à l’environnement, isoler Redis et PostgreSQL sur un réseau privé, prévoir des sauvegardes testées, protéger l’accès aux métriques et vérifier la reprise après panne. Deux réplicas ne rendent ni PostgreSQL ni Redis hautement disponibles.

Pour mesurer un premier palier en lecture, installer k6 et lancer `k6 run qa/load.js` dans le même shell que les variables chargées au point 3. Le scénario de test simule 10 utilisateurs pendant 20 secondes et lit le catalogue. Le lancer d’abord avec un seul backend, puis avec deux, sur la même machine et les mêmes données. Relever durée p95 et erreurs ; les seuils du script sont des objectifs de test, pas une capacité garantie.
