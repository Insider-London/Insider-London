FROM ruby:3.3-bookworm@sha256:9da1ed461864c9770e3deb4280c89cfaf9e998d0e92eae45ba6fcbad7afe66ea

WORKDIR /opt/preview
COPY Gemfile Gemfile.lock ./
RUN bundle install --frozen
COPY config.yml ./config.yml
ENV BUNDLE_GEMFILE=/opt/preview/Gemfile
ENV JEKYLL_ENV=development
WORKDIR /site
CMD ["bundle", "exec", "jekyll", "serve", "--source", "/site", "--destination", "/preview/site", "--config", "/site/_config.yml,/opt/preview/config.yml", "--host", "0.0.0.0", "--port", "4000", "--no-watch"]
