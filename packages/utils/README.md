# PicImpact Utils

`@picimpact/utils/icons` exports custom Solid icons with their animation styles bundled alongside them. Add `@picimpact/utils` as a `workspace:*` dependency in the consuming app.

Available icons: `AlarmClockIcon`, `CompassIcon`, `CopyIcon`, `DeleteIcon`, `DownloadIcon`, `FilePenLineIcon`, `FoldersIcon`, `InstagramIcon`, `LayoutGridIcon`, `LayoutPanelTopIcon`, `LinkIcon`, `MapPinHouseIcon`, `MapPinIcon`, `MaximizeIcon`, `MonitorCogIcon`, `PanelLeftCloseIcon`, `PanelLeftOpenIcon`, `RefreshCWIcon`, `RocketIcon`, `SearchIcon`, `ServerCogIcon`, `SettingsIcon`, `TelescopeIcon`, `UserIcon`, and `XIcon`. All accept `size`, `strokeWidth`, and `class`.

```tsx
import { CopyIcon } from "@picimpact/utils/icons";

<button type="button" data-animated-icon-trigger aria-label="Copy">
  <CopyIcon size={19} />
</button>
```

The button owns the accessible name and action; the SVG is decorative. Place `data-animated-icon-trigger` on the control so hovering anywhere on it animates the icon. The icon stays static on touch devices, on disabled controls, and when reduced motion is enabled. No separate stylesheet import is needed.
