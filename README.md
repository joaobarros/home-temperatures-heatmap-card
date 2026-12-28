# Home Temperatures Heatmap Card

A Home Assistant dashboard card that paints live room temperatures and humidity over your floor plan.

![Heatmap card on a sample floor plan](preview.png)

- Colours fade from room to room, or use one solid colour per room
- A switch between temperature and humidity
- Extra sensors anywhere on the plan, such as by a window
- Outside temperature around the house, with the inside average and the difference
- Playback of the last 24 hours
- Everything is set up in the card editor, including uploading the plan and drawing the rooms

## Install with HACS

1. In HACS, open the three-dot menu and choose **Custom repositories**.
2. Paste this repository's address, choose the type **Dashboard** and select **Add**.
3. Find **Home Temperatures Heatmap Card** in HACS and download it.
4. Refresh your browser.

## Install by hand

1. Copy `home-temperatures-heatmap-card.js` to `config/www`.
2. Under Settings > Dashboards > Resources, add `/local/home-temperatures-heatmap-card.js` as a JavaScript module.
3. Refresh your browser.

## Set up

1. Edit a dashboard and add the **Home Temperatures Heatmap Card**.
2. Select **Upload floor plan** and choose your image. PNG, JPEG and SVG all work, ideally with a white background.
3. Select **Add room**, tap the room's corners on the plan, then choose its sensor. Sensors are grouped by their Home Assistant area. If the same device also measures humidity, that sensor is chosen too.
4. Drag each label to where its sensor is.

The plan is stored in Home Assistant with your other uploaded images. It gets a random address, but anyone who has that address and can reach your Home Assistant can open it without signing in.

You can also enter an image address instead, such as `/local/floorplan.png` for a file in `config/www`.

## Options

Everything here can be set in the editor, except `show_names` and `history`.

| Option | Default | Description |
| --- | --- | --- |
| `image` | | Floor plan address, filled in when you upload one |
| `title` | | Card title |
| `min`, `max` | `16`, `28` (`61`, `82` for °F) | Temperatures at each end of the colour scale |
| `humidity_min`, `humidity_max` | `30`, `70` | Humidity at each end of its colour scale |
| `mode` | `smooth` | `smooth` fades between rooms, `rooms` uses one colour per room |
| `fade` | `8` | Width of the fade, from about 1 (sharp) to 20 (very soft) |
| `outside` | | Outdoor temperature sensor or weather entity |
| `outside_humidity` | | Outdoor humidity sensor. Not needed if `outside` is a weather entity |
| `outside_x`, `outside_y` | automatic | Position of the outside label. If there is no free space it stays hidden until you drag it into place in the editor |
| `show_names` | `true` | Show names under the temperatures |
| `history` | `true` | Show the 24 hour slider |
| `rooms` | | Rooms, each with `name`, `entity`, `humidity`, `points` and label position `x`, `y` |
| `sensors` | | Extra sensors, each with `name`, `entity`, `humidity`, `x` and `y` |

Positions are percentages of the image's width and height.

```yaml
type: custom:home-temperatures-heatmap-card
image: /local/floorplan.png
min: 16
max: 28
outside: sensor.outdoor_temperature
rooms:
  - name: Living room
    entity: sensor.living_room_temperature
    humidity: sensor.living_room_humidity
    x: 24
    y: 31
    points: [[4, 6], [44, 6], [44, 57], [4, 57]]
sensors:
  - name: Window
    entity: sensor.living_room_window_temperature
    x: 9
    y: 20
```

## Good to know

- Shading between sensors is an estimate. It doesn't know about open doors or insulation.
- Rooms without a sensor take their colour from the rooms around them.
- The temperature and humidity switch appears once at least one humidity sensor is chosen.
- The inside and outside difference is only shown for temperature. Relative humidity depends on the temperature, so comparing the two would mislead.
- A weather entity only shows current readings, so it's blank during playback.
