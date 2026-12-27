FROM ghcr.io/foundry-rs/foundry:v1.11.0
USER root
RUN mkdir -p /app/deployments /deployments && chown -R foundry:foundry /app /deployments
USER foundry
WORKDIR /app
COPY --chown=foundry:foundry . .
RUN forge build script
ENTRYPOINT ["sh", "desplegar.sh"]
