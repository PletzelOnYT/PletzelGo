FROM node:22-alpine

WORKDIR /app

# Install pnpm
RUN corepack enable && corepack prepare pnpm@9.12.2 --activate

# Copy package files
COPY package.json pnpm-lock.yaml ./

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code
COPY . .

# Generate build and dependency license metadata from this image's installed packages.
RUN pnpm run generate:about

# Expose port
EXPOSE 8081

# Start the application
CMD ["pnpm", "start"]
