ARG PLAYWRIGHT
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT}-noble
# GitHub's machines have the current Git, which is newer than the one in Ubuntu.
RUN apt-get update && apt-get install -y --no-install-recommends software-properties-common && add-apt-repository -y ppa:git-core/ppa && apt-get install -y --no-install-recommends build-essential curl git xvfb xauth && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --no-modify-path && chmod -R a+rwX /opt/cargo /opt/rustup
