# Habit Tracker PWA

A simple Habit Tracker without ads or in-app purchases. I couldn't find one that was simple and just got out the way. So I decided to vibe-code one.

> Vibecoded using **Antigravity IDE**.


## Screenshots

### Phone

| | | | |
|:---:|:---:|:---:|:---:|
| <img src="screenshots/main_page.png" width="200" alt="Dashboard" /> | <img src="screenshots/stats.png" width="200" alt="Stats" /> | <img src="screenshots/stats_3.png" width="200" alt="Detailed stats" /> | <img src="screenshots/settings.png" width="200" alt="Settings" /> |

### Tablet

| |
|:---:|
| <img src="screenshots/tablet.PNG" width="600" alt="Tablet" /> |

### Watch (Wear OS)

| Screenshot | Recording |
|:---:|:---:|
| <img src="android/screenshots/wearos_screenshot.png" width="250" alt="Wear OS habit list" /> | <img src="android/screenshots/wearos_recording.gif" width="250" alt="Wear OS recording" /> |

### Watch (Pebble)

| |
|:---:|
| <img src="screenshots/pebble_screenshot.png" width="200" alt="Pebble habit list" /> |

## Features

-   **Smart Tracking**: Daily, Weekly, and Monthly habits with auto-reset.
-   **Flexible Goals**: Track binary completion (Done/Not Done) or specific counts (e.g., 5 cups of water).
-   **Visual Stats**: View streaks and completion progress.
-   **Offline Ready**: Works without internet connection.
-   **Clean UI**: Dark mode design with glassmorphism elements.

## Tech Stack

-   **Frontend**: React, Vite, GitHub Pages
-   **Backend**: Firebase (Firestore, Auth)
-   **Styling**: Vanilla CSS (Custom Properties & Glassmorphism)
-   **Icons**: Lucide React
-   **Wear OS**: Kotlin, Jetpack Compose
-   **Pebble**: C (Pebble SDK 4.33, Emery 200x228, Basalt, Chalk, Diorite, Aplite), PebbleKit JS

## Getting Started

### Web App

1.  **Clone & Install**:
    ```bash
    git clone <repo-url>
    cd HabitTracker
    npm install
    ```
2.  **Run Locally**:
    ```bash
    npm run dev
    ```
    Open `http://localhost:5173`.

### Wear OS App

To build or run the Wear OS app, open the `android` directory in Android Studio. Ensure you have the necessary SDKs and a Wear OS emulator configured.

### Pebble App (Pebble Time 2)

The Pebble app is located in the [`pebble/`](./pebble) directory. For instructions on installing the SDK, building the project, and deploying to an emulator or physical watch, follow the official Rebble developer documentation:
👉 [**Rebble SDK Documentation**](https://developer.repebble.com/sdk/)

## Hosting & Backend Architecture

- **Web App Hosting**: The web application is hosted on **GitHub Pages** under the custom domain [https://habit-tracker.sumitgouthaman.com/](https://habit-tracker.sumitgouthaman.com/). Deployments are handled automatically via GitHub Actions ([`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)) whenever commits are pushed to the `main` branch.
- **Backend Services**: **Firebase** is used strictly as a backend service for **Cloud Firestore** (data storage, security rules, and indexes) and **Firebase Authentication** (Google sign-in). Firebase Hosting is not used.

## Deployment & Setup

For detailed backend configuration (Security Rules, Indexes) and deployment instructions, see:
👉 [**firebase/SETUP.md**](./firebase/SETUP.md)


