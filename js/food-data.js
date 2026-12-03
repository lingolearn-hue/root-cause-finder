/* RCA Workbench – food-data.js
 * Standard food values for the calorie tracker. Approximate typical averages
 * (kcal per step; step mostly 100 g). Check the package label for exact values.
 */
'use strict';
RCA.FOODS = [
  // [group, name, step, unit, kcal per step]
  ['Grains', 'Bread', 100, 'g', 250], ['Grains', 'Pasta (cooked)', 100, 'g', 150], ['Grains', 'Rice (cooked)', 100, 'g', 130],
  ['Grains', 'Potatoes (boiled)', 100, 'g', 75], ['Grains', 'Fries', 100, 'g', 300], ['Grains', 'Oats / muesli (dry)', 100, 'g', 370],
  ['Grains', 'Breakfast cereal', 100, 'g', 380],
  ['Protein', 'Chicken breast', 100, 'g', 165], ['Protein', 'Beef / steak', 100, 'g', 250], ['Protein', 'Pork', 100, 'g', 240],
  ['Protein', 'Sausage', 100, 'g', 300], ['Protein', 'Ham / cold cuts', 100, 'g', 140], ['Protein', 'Fish (white)', 100, 'g', 100],
  ['Protein', 'Salmon', 100, 'g', 200], ['Protein', 'Tofu', 100, 'g', 120], ['Protein', 'Egg', 1, 'pc', 75], ['Protein', 'Lentils / beans (cooked)', 100, 'g', 115],
  ['Dairy', 'Cheese', 100, 'g', 380], ['Dairy', 'Yogurt (plain)', 100, 'g', 60], ['Dairy', 'Fruit yogurt', 100, 'g', 100],
  ['Dairy', 'Quark / skyr', 100, 'g', 65], ['Dairy', 'Milk (glass)', 250, 'ml', 160],
  ['Fats', 'Butter', 10, 'g', 72], ['Fats', 'Oil', 10, 'g', 88], ['Fats', 'Nuts', 100, 'g', 600], ['Fats', 'Peanut butter', 100, 'g', 590],
  ['Fruit & veg', 'Vegetables', 100, 'g', 30], ['Fruit & veg', 'Salad', 100, 'g', 20], ['Fruit & veg', 'Apple', 100, 'g', 52],
  ['Fruit & veg', 'Banana', 100, 'g', 90], ['Fruit & veg', 'Berries', 100, 'g', 45], ['Fruit & veg', 'Orange', 100, 'g', 47],
  ['Treats', 'Pizza', 100, 'g', 270], ['Treats', 'Burger', 1, 'pc', 500], ['Treats', 'Chocolate', 100, 'g', 540],
  ['Treats', 'Chips / crisps', 100, 'g', 540], ['Treats', 'Cake / pastry', 100, 'g', 400], ['Treats', 'Cookies', 100, 'g', 480],
  ['Treats', 'Ice cream', 100, 'g', 210],
  ['Drinks', 'Soft drink (glass)', 250, 'ml', 105], ['Drinks', 'Juice (glass)', 250, 'ml', 115], ['Drinks', 'Latte / cappuccino', 250, 'ml', 130],
  ['Drinks', 'Beer', 500, 'ml', 215], ['Drinks', 'Wine', 150, 'ml', 125], ['Drinks', 'Water', 250, 'ml', 0]
].map(([group, name, step, unit, kcal]) => ({ group, name, step, unit, kcal }));
