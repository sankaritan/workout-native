# Workout App

<table>
<tr>
<td width="60%">

_"Workout a day, keeps doctor away"_

A fitness/workout planning and tracking application built with Expo (React Native) primarily for use in a phone browser.

> **🚧 Beta Forever Badge**
> 
> 1. This started as a learning project and it probably shows! 
> 1. Security bugs are likely chilling in the codebase, mobile testing has been... let's call it "selective"

Workout App helps you design, track, and analyze your fitness journey with three core capabilities. Create personalized workout plans through an intuitive wizard that generates scientifically-backed programs based on your weekly frequency, available equipment, and training focus. Choose between hypertrophy, strength, or endurance goals, and select program durations from 4 to 12 weeks.

Track your workouts in real-time with an easy-to-use interface that logs sets, reps, and weights while showing your previous performance data to help you progressively overload. Review your fitness progress with a comprehensive history calendar that visualizes completed workouts. View detailed exercise-specific charts that track your strength gains over time.

</td>
<td width="40%">

<img src="intro-image.png" alt="Workout App Screenshot" width="100%">

</td>
</tr>
</table>

## Features

### Plan Creation Wizard

A 5-step wizard generates personalized workout plans:

1. **Frequency** - Choose 2-5 training days per week (determines training split)
2. **Equipment** - Select available equipment: barbells, dumbbells, cables, machines, kettlebells, or bodyweight
3. **Training Focus** - Pick your goal: Strength (5x3-5 reps), Balanced (3x8-12), or Endurance (3x15-20)
4. **Exercise Review** - Customize exercises per muscle group: swap alternatives, add extras, or remove
5. **Plan Review** - Reorder exercises with drag-and-drop, set program duration (4-12 weeks)

**Training Splits** (auto-selected based on frequency):
- 2-3 days/week → Full Body
- 4 days/week → Upper/Lower
- 5+ days/week → Push/Pull/Legs

### Workout Tracking

- **Set Logger** - Tap +/- buttons to adjust weight, reps per set
- **Auto-prefill** - Completed set values copy to next set automatically
- **Previous Performance** - See last session's numbers for each exercise
- **Pause/Resume** - In-progress workouts save automatically, continue anytime
- **Personal Records** - Tracks your max weight per exercise

### Progress Analytics

- **History Calendar** - Monthly view with workout days highlighted
- **Workout Streaks** - Track consecutive training days
- **Progress Charts** - Per-exercise weight progression over time

### Data Management

- **Private accounts** with Google sign-in for approved Gmail addresses.
- **Cloud sync** for plans, history, preferences, and workouts in progress.
- **Offline logging** in an open workout. Pending changes upload on reconnect. The last edit accepted by the server wins for a set.
- **Data export** from Settings.

### Exercise Library

108+ exercises covering 6 muscle groups (Chest, Back, Shoulders, Arms, Legs, Core) across 6 equipment types. The generator uses smart muscle distribution to ensure proper recovery between sessions.

## Tech Stack

- **Framework**: Expo SDK 54 with React Native
- **Language**: TypeScript (strict mode)
- **Routing**: Expo Router (file-based routing)
- **Styling**: NativeWind v4 (Tailwind CSS for React Native)
- **Storage**: Cloudflare D1 behind Pages Functions, with an encrypted IndexedDB queue for pending edits
- **Authentication**: Google via Cloudflare Access
- **Drag & Drop**: @dnd-kit (web), react-native-draggable-flatlist (native)
- **Charts**: Custom SVG-based ProgressChart component
- **Testing**: Jest + React Native Testing Library
- **Icons**: MaterialIcons from @expo/vector-icons
- **Fonts**: Lexend (display), Noto Sans (body)

## Prerequisites

- **Node.js** 22.13 or later is required for the SQLite API tests.
- **npm**: Comes with Node.js
- **nvm** (optional but recommended): For managing Node versions

## Getting Started

### 1. Install Node.js

With nvm, install and select the latest LTS release.

```bash
nvm install --lts
nvm use --lts
```

Otherwise, download and install the LTS release from [nodejs.org](https://nodejs.org/).

### 2. Install Dependencies

```bash
npm install
```

### 3. Start the development server

The Expo development build uses local storage. In **Settings → Development data**, use **Seed sample data** to replace local workouts with a fictional plan and history, or **Clear local data** to start fresh with the built-in exercise catalog. These controls are available only in development.

```bash
npm start
```

This will start the Expo development server. You can then:
- Press `w` to open in web browser
- Press `i` to open in iOS simulator (macOS only)
- Press `a` to open in Android emulator
- Scan the QR code with Expo Go app on your phone

## Available Commands

```bash
npm start              # Start Expo dev server (interactive)
npm run web            # Start for web directly
npm run ios            # Start for iOS simulator
npm run android        # Start for Android emulator

npm test               # Run tests once
npm run test:watch     # Run tests in watch mode
npm run test:coverage  # Run tests with coverage report

npm run typecheck      # Run TypeScript type checking
```

## Project Structure

```
workout-app/
├── app/                    # Expo Router routes (file-based routing)
│   ├── (tabs)/            # Tab navigation: home, history, settings
│   ├── wizard/            # 5-step plan creation wizard
│   ├── workout/           # Workout plan detail view
│   ├── session/           # Active workout tracking
│   ├── exercise/          # Exercise history and progress charts
│   └── _layout.tsx        # Root layout with fonts and navigation
├── components/
│   ├── ui/                # Reusable UI components (Button, Card, etc.)
│   ├── SetTracker.tsx     # Weight/reps logging component
│   ├── ProgressChart.tsx  # SVG line chart for progress
│   ├── Calendar.tsx       # Monthly calendar with highlights
│   └── SortableList.tsx   # Drag-drop reordering (platform-specific)
├── lib/
│   ├── storage/           # AsyncStorage wrapper, types, seed data
│   ├── backup/            # JSON export/import functionality
│   ├── workout-generator/ # Plan generation algorithm
│   └── utils/             # Utility functions (cn.ts for classnames)
├── constants/
│   └── theme.ts           # Design tokens and theme configuration
└── global.css             # Global styles for NativeWind
```

### Key Concepts

#### Expo Router File Naming Conventions

- **`(folderName)/`** - Route groups: Parentheses create logical groups without affecting the URL structure
  - Example: `app/(tabs)/index.tsx` → URL: `/`
- **`+filename.tsx`** - Special routes: Plus sign indicates special functionality
  - `+html.tsx` - Custom HTML template for web
  - `+not-found.tsx` - 404 error page
- **`_layout.tsx`** - Layout files: Underscore indicates layout components

#### Path Aliases

Use `@/` for absolute imports:
```typescript
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';
```

## Testing

### Running Tests

```bash
npm test               # Run all tests
npm run test:watch     # Watch mode for TDD
npm run test:coverage  # Generate coverage report
```

### Testing Conventions

- **NEVER** place test files in `app/` directory - files there become routes
- For components and libraries: place tests next to code
  - Same directory: `Button.tsx` + `Button.test.tsx`
  - Or subdirectory: `Button.tsx` + `__tests__/Button.test.tsx`
- All test files must use TypeScript (`.test.tsx` or `.test.ts`)
- Follow TDD approach: write tests first, then implement features

### Example Test

```typescript
import { render, screen } from '@testing-library/react-native';
import { Button } from './Button';

describe('Button', () => {
  it('renders correctly', () => {
    render(<Button>Click me</Button>);
    expect(screen.getByText('Click me')).toBeTruthy();
  });
});
```

## Design System

### Colors

Configured in `tailwind.config.js`:

```
primary:          #13ec6d (bright green)
background-dark:  #102218
surface-dark:     #1c2e24
text-muted:       #9db9a8
```

### Using Styles

NativeWind allows you to use Tailwind classes directly:

```tsx
import { View, Text } from 'react-native';

export function Card() {
  return (
    <View className="bg-surface-dark p-4 rounded-lg">
      <Text className="text-white font-bold">Hello World</Text>
    </View>
  );
}
```

Use the `cn()` utility to merge classes conditionally:

```tsx
import { cn } from '@/lib/utils/cn';

<Button className={cn('bg-primary', isDisabled && 'opacity-50')} />
```

## Development Workflow

1. **Start dev server**: `npm start` or `npm run web`
2. **Write tests first** (TDD approach): Create test files before implementation
3. **Implement features**: Build components and logic to pass tests
4. **Run tests**: `npm test` to ensure everything works
5. **Type check**: `npm run typecheck` to catch TypeScript errors
6. **Iterate**: Make changes and test immediately with hot reload

## Troubleshooting

### "configs.toReversed is not a function" Error

Check `node --version` in the terminal running Metro. If it falls below the [required version](#prerequisites), [update Node.js](#1-install-nodejs) and restart Metro.

### "TypeError: fetch failed" on Startup

Use offline mode to bypass network checks:
```bash
npx expo start --web --offline
```

### Tests Not Running

- Ensure test files use `.test.ts` or `.test.tsx` extension
- Check that tests are in `__tests__/` directories or next to code
- Verify tests are NOT in `app/` directory (those become routes)

### Metro Bundler Issues

Clear cache and restart:
```bash
npx expo start -c
```

## Additional Resources

- [Expo Documentation](https://docs.expo.dev/)
- [Expo Router Documentation](https://docs.expo.dev/router/introduction/)
- [NativeWind Documentation](https://www.nativewind.dev/)
- [React Native Documentation](https://reactnative.dev/)

## Deployment

Production runs on Cloudflare Pages with Google sign-in. Follow the [cloud setup and recovery guide](docs/cloud-deployment.md) to provision D1, configure the Gmail allowlist, and check the release. Browser and iOS Home Screen users start with a fresh cloud account. On the first successful load, the app clears legacy workout data on that browser.

## Contributing

1. Follow the TDD approach
2. Write TypeScript for all code
3. Use the design system colors and components
4. Run tests and type checking before committing
5. Keep components focused and reusable

For detailed development guidelines, see [AGENTS.md](./AGENTS.md).
